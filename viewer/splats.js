import {
  AddEquation,
  BufferAttribute,
  CustomBlending,
  DataTexture,
  DoubleSide,
  FloatType,
  GLSL3,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  NearestFilter,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
  RGBAFormat,
  SrcAlphaFactor,
  Vector2,
  Vector3,
} from "three";

const vertexShader = `
precision highp float;
precision highp int;
in vec3 position;
in float splatId;
uniform mat4 modelViewMatrix, projectionMatrix;
uniform sampler2D shapeData, lightingData;
uniform vec2 viewport;
uniform vec3 eye;
uniform float layerOpacity, radiance;
out vec2 sigma;
flat out vec4 tint;

vec4 shape(int i) { return texelFetch(shapeData, ivec2(i % 1024, i / 1024), 0); }
vec3 coefficient(int i) { return texelFetch(lightingData, ivec2(i % 1024, i / 1024), 0).rgb; }
vec3 illumination(int base, vec3 d) {
  float x=d.x, y=d.y, z=d.z, xx=x*x, yy=y*y, zz=z*z;
  vec3 rgb = 0.5 + 0.282094792 * coefficient(base);
  rgb += 0.488602512 * (-y*coefficient(base+1) + z*coefficient(base+2) - x*coefficient(base+3));
  rgb += 1.092548431*x*y*coefficient(base+4) - 1.092548431*y*z*coefficient(base+5)
       + 0.315391565*(2.0*zz-xx-yy)*coefficient(base+6) - 1.092548431*x*z*coefficient(base+7)
       + 0.546274215*(xx-yy)*coefficient(base+8);
  rgb += -0.590043590*y*(3.0*xx-yy)*coefficient(base+9) + 2.890611443*x*y*z*coefficient(base+10)
       - 0.457045799*y*(4.0*zz-xx-yy)*coefficient(base+11) + 0.373176333*z*(2.0*zz-3.0*xx-3.0*yy)*coefficient(base+12)
       - 0.457045799*x*(4.0*zz-xx-yy)*coefficient(base+13) + 1.445305721*z*(xx-yy)*coefficient(base+14)
       - 0.590043590*x*(xx-3.0*yy)*coefficient(base+15);
  return max(rgb, vec3(0.));
}
void main() {
  int id=int(splatId+0.5);
  vec4 point=shape(3*id);
  vec3 p=(modelViewMatrix * vec4(point.xyz,1.)).xyz;
  gl_Position=vec4(0.,0.,2.,1.);
  if(p.z >= -0.005 || point.a<0.0039) return;
  vec4 clip=projectionMatrix*vec4(p,1.);
  vec4 a=shape(3*id+1); vec2 b=shape(3*id+2).xy;
  mat3 covariance=mat3(a.x,a.y,a.z, a.y,a.w,b.x, a.z,b.x,b.y);
  mat3 viewAxes=transpose(mat3(modelViewMatrix));
  vec2 focal=0.5*viewport*vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  vec3 dx=focal.x/(-p.z)*(viewAxes[0]-p.x/p.z*viewAxes[2]);
  vec3 dy=focal.y/(-p.z)*(viewAxes[1]-p.y/p.z*viewAxes[2]);
  float xx=dot(dx,covariance*dx)+0.3, xy=dot(dx,covariance*dy), yy=dot(dy,covariance*dy)+0.3;
  float mid=0.5*(xx+yy), delta=length(vec2(0.5*(xx-yy),xy));
  float major=mid+delta, minor=max(0.1,mid-delta);
  vec2 axis=abs(xy)>1e-7 ? normalize(vec2(xy,major-xx)) : (xx>=yy ? vec2(1,0) : vec2(0,1));
  vec2 extent=min(sqrt(8.*vec2(major,minor)), vec2(2.*min(1024.,min(viewport.x,viewport.y))));
  if(any(greaterThan(abs(clip.xy/clip.w), 1.+2.*extent.x/viewport))) return;
  vec2 offset=axis*position.x*extent.x + vec2(axis.y,-axis.x)*position.y*extent.y;
  clip.xy += 2.*offset/viewport*clip.w;
  gl_Position=clip;
  sigma=position.xy*2.828427125;
  vec3 color=illumination(16*id, normalize(point.xyz-eye));
  tint=vec4(color*radiance*mix(point.a,1.,.5+.5*radiance), point.a*layerOpacity);
}`;

const fragmentShader = `
precision highp float;
in vec2 sigma;
flat in vec4 tint;
out vec4 pixel;
void main() {
  float alpha=min(.99,tint.a*exp(-.5*dot(sigma,sigma)));
  if(alpha<1./255.) discard;
  pixel=vec4(tint.rgb,alpha);
}`;

function floatTexture(texels) {
  const width = 1024,
    height = Math.ceil(texels / width);
  const data = new Float32Array(width * height * 4);
  const texture = new DataTexture(data, width, height, RGBAFormat, FloatType);
  texture.magFilter = texture.minFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

function writeCovariance(data, offset, rot, scale, i) {
  const x = rot.getX(i),
    y = rot.getY(i),
    z = rot.getZ(i),
    w = rot.getW(i);
  const sx = scale.getX(i) ** 2,
    sy = scale.getY(i) ** 2,
    sz = scale.getZ(i) ** 2;
  const r00 = 1 - 2 * (y * y + z * z),
    r01 = 2 * (x * y - w * z),
    r02 = 2 * (x * z + w * y);
  const r10 = 2 * (x * y + w * z),
    r11 = 1 - 2 * (x * x + z * z),
    r12 = 2 * (y * z - w * x);
  const r20 = 2 * (x * z - w * y),
    r21 = 2 * (y * z + w * x),
    r22 = 1 - 2 * (x * x + y * y);
  data[offset] = r00 * r00 * sx + r01 * r01 * sy + r02 * r02 * sz;
  data[offset + 1] = r00 * r10 * sx + r01 * r11 * sy + r02 * r12 * sz;
  data[offset + 2] = r00 * r20 * sx + r01 * r21 * sy + r02 * r22 * sz;
  data[offset + 3] = r10 * r10 * sx + r11 * r11 * sy + r12 * r12 * sz;
  data[offset + 4] = r10 * r20 * sx + r11 * r21 * sy + r12 * r22 * sz;
  data[offset + 5] = r20 * r20 * sx + r21 * r21 * sy + r22 * r22 * sz;
}

// All source clouds have identity transforms. Depth order changes only when the
// camera direction changes. A stable counting sort avoids allocating per-point objects.
export class SplatLayer {
  constructor(source, reflection = false) {
    const lookup = (name) =>
      source.getAttribute("khr_gaussian_splatting:" + name.toLowerCase());
    const position = source.getAttribute("position"),
      scale = lookup("scale"),
      rotation = lookup("rotation"),
      alpha = lookup("opacity");
    const count = (this.count = position.count);
    this.centers = position.array;
    const shape = floatTexture(count * 3),
      lighting = floatTexture(count * 16);
    const values = shape.image.data,
      colors = lighting.image.data;
    for (let i = 0; i < count; i++) {
      const k = 12 * i;
      values[k] = position.getX(i);
      values[k + 1] = position.getY(i);
      values[k + 2] = position.getZ(i);
      values[k + 3] = alpha.getX(i);
      writeCovariance(values, k + 4, rotation, scale, i);
    }
    let term = 0;
    for (let degree = 0; degree <= 3; degree++) {
      for (let m = 0; m <= 2 * degree; m++, term++) {
        const attribute = lookup(`sh_degree_${degree}_coef_${m}`);
        for (let i = 0; i < count; i++) {
          const k = (i * 16 + term) * 4;
          colors[k] = attribute.getX(i);
          colors[k + 1] = attribute.getY(i);
          colors[k + 2] = attribute.getZ(i);
        }
      }
    }
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(
        new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]),
        3,
      ),
    );
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    this.order = new InstancedBufferAttribute(new Float32Array(count), 1);
    geometry.setAttribute("splatId", this.order);
    geometry.instanceCount = count;
    this.uniforms = {
      shapeData: { value: shape },
      lightingData: { value: lighting },
      viewport: { value: new Vector2() },
      eye: { value: new Vector3() },
      layerOpacity: { value: reflection ? 0.5 : 1 },
      radiance: { value: reflection ? 0.5 : 1 },
    };
    const material = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: this.uniforms,
      side: DoubleSide,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: SrcAlphaFactor,
      blendDst: OneMinusSrcAlphaFactor,
      // Keep the opaque tabletop alpha when capturing the color pass as an image.
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
      depthTest: !reflection,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = reflection
      ? "Table reflections"
      : "Tools and pegboard accessories";
    this.mesh.renderOrder = -2;
    this.mesh.frustumCulled = false;
    this.lastAxis = new Vector3(0, 0, 0);
    this.axis = new Vector3();
    this.view = new Matrix4();
    this.depths = new Float32Array(count);
    this.keys = new Uint16Array(count);
    this.bins = new Uint32Array(16384);
  }
  update(camera, width, height) {
    this.uniforms.viewport.value.set(width, height);
    this.uniforms.eye.value.copy(camera.position);
    this.view.copy(camera.matrixWorldInverse);
    const m = this.view.elements,
      axis = this.axis.set(m[2], m[6], m[10]);
    if (axis.distanceToSquared(this.lastAxis) < 1e-12) return;
    this.lastAxis.copy(axis);
    const pos = this.centers,
      depths = this.depths,
      bins = this.bins,
      keys = this.keys;
    let low = Infinity,
      high = -Infinity;
    for (let i = 0, k = 0; i < this.count; i++, k += 3) {
      const d = axis.x * pos[k] + axis.y * pos[k + 1] + axis.z * pos[k + 2];
      depths[i] = d;
      low = Math.min(low, d);
      high = Math.max(high, d);
    }
    bins.fill(0);
    const scale = (bins.length - 1) / Math.max(high - low, 1e-8);
    for (let i = 0; i < this.count; i++) {
      const key = Math.max(
        0,
        Math.min(bins.length - 1, Math.floor((depths[i] - low) * scale)),
      );
      keys[i] = key;
      bins[key]++;
    }
    let end = 0;
    for (let i = 0; i < bins.length; i++) {
      const size = bins[i];
      bins[i] = end;
      end += size;
    }
    for (let i = 0; i < this.count; i++) this.order.array[bins[keys[i]]++] = i;
    this.order.needsUpdate = true;
  }
}
