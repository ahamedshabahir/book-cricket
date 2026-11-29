import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  ClampToEdgeWrapping,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  ShadowMaterial,
  Vector3,
} from "three";
import { PRINT } from "./book-paper.js";
import { deskView } from "./desk-view.js";
import { PageGrip } from "./page-grip.js";

const WIDTH = 0.124,
  DEPTH = 0.187,
  THICK = 0.0125,
  BOARD = 0.0007;
const SPINE = new Vector3(-0.065, -0.0039, 0.016);
const ROLL = -0.14;
const GRID_X = 32,
  GRID_Z = 36;
const FOLD_WIDTH = 0.067,
  FOLD_DEPTH = 0.096;
const FOLD_REACH = 1 / Math.hypot(1 / FOLD_WIDTH, 1 / FOLD_DEPTH);
const NX = FOLD_REACH / FOLD_WIDTH,
  NZ = FOLD_REACH / FOLD_DEPTH;

function distanceIntoFold(u, v) {
  return FOLD_REACH *
    (1 - ((1 - u) * WIDTH) / FOLD_WIDTH - ((1 - v) * DEPTH) / FOLD_DEPTH);
}

function foldAngle(lift, packet) {
  return lift * (2.64 + 0.075 * (packet - 0.5));
}

function texture(canvas) {
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  return t;
}

// A page runs from its spine (u=0) to its fore-edge (u=1).
// v increases from the head of the page toward the reader.
function surface(parent, material, columns, rows, vertex, uv) {
  const count = (columns + 1) * (rows + 1),
    geom = new BufferGeometry();
  const pos = new BufferAttribute(new Float32Array(count * 3), 3),
    tex = new Float32Array(count * 2),
    coords = [];
  const indices = [];
  for (let z = 0; z <= rows; z++)
    for (let x = 0; x <= columns; x++) {
      const i = z * (columns + 1) + x,
        u = x / columns,
        v = z / rows;
      coords.push([u, v]);
      tex.set(uv(u, v), i * 2);
      if (x < columns && z < rows) {
        const j = i + columns + 1;
        indices.push(i, j, i + 1, i + 1, j, j + 1);
      }
    }
  geom.setAttribute("position", pos);
  geom.setAttribute("uv", new BufferAttribute(tex, 2));
  geom.setIndex(indices);
  const mesh = new Mesh(geom, material);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  const out = new Vector3();
  return () => {
    for (let i = 0; i < count; i++) {
      vertex(coords[i][0], coords[i][1], out);
      pos.setXYZ(i, out.x, out.y, out.z);
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  };
}
const plainUV = (u, v) => [u, 1 - v];

export class Paperback {
  constructor(art, hand) {
    this.group = new Group();
    this.group.name = "Paperback and page-turning hand";
    this.group.position.copy(SPINE);
    this.group.rotation.y = ROLL;
    this.pose = { lift: 0, cut: 0.5 };
    this.surfaces = [];
    this.temp = new Vector3();
    const coverMap = texture(art.cover);
    this.folioMap = texture(art.page);
    const material = (options) =>
      new MeshStandardMaterial({ roughness: 0.96, ...options });
    const cover = material({ map: coverMap });
    const folio = material({ map: this.folioMap });
    const edge = material({ map: texture(art.edges), side: DoubleSide });
    const recto = material({ color: 0xf5f0e1 });
    const verso = material({ color: 0xebe5d5, side: BackSide });
    const add = (mat, nx, nz, fn, coords = plainUV) =>
      this.surfaces.push(surface(this.group, mat, nx, nz, fn, coords));
    const base = (u, v, k, o) => this.basePoint(u, v, k, o);
    add(folio, 1, 1, (u, v, o) => base(u, v, 1, o));
    this.edges(add, base, edge, 0, 1, 1);
    add(recto, 1, 1, (u, v, o) =>
      o.set(u * (WIDTH + 0.0008), 0.00025, (v - 0.5) * (DEPTH + 0.0011)),
    );
    const cuts = [0, 0.24, 0.57, 0.85, 1];
    for (let i = 1; i < cuts.length; i++) {
      const low = cuts[i - 1],
        high = cuts[i],
        packet = (low + high) / 2;
      const point = (u, v, k, o) =>
        this.leafPoint(u, v, low + k * (high - low), packet, o);
      add(i === cuts.length - 1 ? cover : recto, GRID_X, GRID_Z, (u, v, o) =>
        point(u, v, 1, o),
      );
      add(verso, GRID_X, GRID_Z, (u, v, o) => point(u, v, 0, o));
      this.edges(add, point, edge, low, high, GRID_Z);
    }
    this.hand = hand;
    this.pageGrip = new PageGrip(hand);
    this.group.add(hand);
    this.grip = new Vector3();
    this.lightDesk();
    this.setPose(this.pose);
  }

  edges(add, point, mat, low, high, segments) {
    const edgeUV = (u, k) => [u, low + (high - low) * k];
    for (const v of [0, 1])
      add(mat, segments, 1, (u, k, o) => point(u, v, k, o), edgeUV);
    for (const u of [0, 1])
      add(mat, segments, 1, (v, k, o) => point(u, v, k, o), edgeUV);
  }

  lightDesk() {
    const sky = new HemisphereLight(0xf6f7f2, 0xc3b8a9, 1.8);
    const sun = new DirectionalLight(0xffefda, 1.28);
    sun.position.set(0.26, 0.48, -0.17);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, {
      left: -0.25,
      right: 0.25,
      top: 0.26,
      bottom: -0.26,
      near: 0.03,
      far: 1.1,
    });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.radius = 2.7;
    sun.shadow.normalBias = 0.0002;
    sun.shadow.bias = -0.0002;
    this.group.add(sky, sun, sun.target);
    const receiver = new Mesh(
      new PlaneGeometry(0.78, 0.75),
      new ShadowMaterial({
        color: 0x322717,
        opacity: 0.3,
        depthWrite: false,
      }),
    );
    receiver.rotation.x = -Math.PI / 2;
    receiver.position.y = 0.00008;
    receiver.receiveShadow = true;
    receiver.renderOrder = 1;
    this.group.add(receiver);

    const patch = document.createElement("canvas");
    patch.width = 192;
    patch.height = 288;
    const c = patch.getContext("2d");
    c.filter = "blur(5px)";
    c.fillStyle = "rgba(51,39,24,.45)";
    c.fillRect(10, 11, 172, 266);
    const contact = new Mesh(
      new PlaneGeometry(WIDTH * 1.1, DEPTH * 1.08),
      new MeshBasicMaterial({
        map: texture(patch),
        transparent: true,
        depthWrite: false,
      }),
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.set(WIDTH / 2 - 0.0008, 0.00013, 0.001);
    contact.renderOrder = 2;
    this.group.add(contact);
  }

  basePoint(u, v, k, out) {
    return out.set(
      u * WIDTH,
      BOARD + k * THICK * (1 - this.pose.cut),
      (v - 0.5) * DEPTH,
    );
  }
  leafPoint(u, v, k, packet, out) {
    const x = u * WIDTH,
      z = (v - 0.5) * DEPTH;
    const rest = BOARD + THICK * (1 - this.pose.cut),
      height = k * THICK * this.pose.cut;
    // Only the triangular corner bends. Arc length stays constant on the fold.
    const along = distanceIntoFold(u, v);
    const angle = foldAngle(this.pose.lift, packet);
    if (along <= 0 || angle <= 0.00001) return out.set(x, rest + height, z);
    const radius = FOLD_REACH / angle,
      theta = along / radius;
    const retreat = along - radius * Math.sin(theta) + height * Math.sin(theta);
    return out.set(
      x - NX * retreat,
      rest + radius * (1 - Math.cos(theta)) + height * Math.cos(theta),
      z - NZ * retreat,
    );
  }
  leafNormal(u, v, packet, out) {
    const theta = Math.max(0, distanceIntoFold(u, v)) * foldAngle(this.pose.lift, packet) / FOLD_REACH;
    const bend = -Math.sin(theta);
    return out.set(NX * bend, Math.cos(theta), NZ * bend);
  }
  setPose(pose) {
    Object.assign(this.pose, pose);
    for (const update of this.surfaces) update();
    this.leafPoint(1, 1, 1, 0.925, this.grip);
    this.pageGrip.update(this, this.pose.lift);
    this.group.updateMatrixWorld(true);
  }
  reprint() {
    this.folioMap.needsUpdate = true;
  }
  viewGeometry(camera) {
    const project = (x, y, z) => {
      this.group.localToWorld(this.temp.set(x, y, z)).project(camera);
      return [(1 + this.temp.x) / 2, (1 - this.temp.y) / 2];
    };
    const rest = BOARD + THICK * (1 - this.pose.cut);
    const printed = (x, y) =>
      project(
        (x / PRINT.width) * WIDTH,
        rest,
        (y / PRINT.height - 0.5) * DEPTH,
      );
    const origin = printed(PRINT.x, PRINT.y);
    const unitX = printed(PRINT.x + 10, PRINT.y);
    const unitY = printed(PRINT.x, PRINT.y + 10);
    const corners = [];
    for (const x of [0, WIDTH])
      for (const z of [-DEPTH / 2, DEPTH / 2])
        for (const y of [BOARD, BOARD + THICK]) corners.push(project(x, y, z));
    corners.push(project(this.grip.x - 0.049, 0.04, this.grip.z + 0.048));
    const xs = corners.map((p) => p[0]),
      ys = corners.map((p) => p[1]);
    // The printed credit sits on the flat part of the cover, above the curl.
    // These corners are measured in the original 760 × 1140 jacket artwork.
    const credit = [[380, 94], [713, 94], [713, 145], [380, 145]].map(([x, y]) =>
      project(x / 760 * WIDTH, BOARD + THICK, (y / 1140 - 0.5) * DEPTH),
    );
    return {
      origin,
      unitX,
      unitY,
      credit,
      bounds: [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
      ],
    };
  }
}

// Look across the wrist toward the exposed page corner.
export function frameDesk(camera, width, height) {
  const aspect = width / height,
    { portrait, span } = deskView(aspect);
  const yaw = portrait ? 0.59 : 0.72;
  const down = new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
  const at = portrait
    ? new Vector3(0.0276, 0, -0.0233)
    : new Vector3(0.0041, 0, 0.0147);
  const distance = 0.64,
    tilt = portrait ? 0.45 : 0.44;
  camera.aspect = aspect;
  camera.fov = (2 * Math.atan(span / (2 * distance)) * 180) / Math.PI;
  camera.position.copy(at).addScaledVector(down, distance * Math.sin(tilt));
  camera.position.y += distance * Math.cos(tilt);
  camera.up.copy(down).multiplyScalar(-Math.cos(tilt));
  camera.up.y = Math.sin(tilt);
  camera.lookAt(at);
  camera.rotateZ(portrait ? 0.21 : 0.29);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}
