import {
  LinearFilter,
  NoColorSpace,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { SplatLayer } from "./splats.js";
import { createGame } from "./game.js";
import { Paperback, frameDesk } from "./paperback.js";
import { readHand } from "./hand-loader.js";
import { createPaperArt } from "./book-paper.js";
import { createIntro } from "./intro.js";

const intro = createIntro();
const game = createGame(intro);
const canvas = document.querySelector("#room-canvas");
async function readModel() {
  const el = document.getElementById("model");
  if (el.dataset.url) {
    const response = await fetch(el.dataset.url);
    if (!response.ok) throw new Error(`Could not load the workbench (${response.status})`);
    if (!response.body) return response.arrayBuffer();
    const viewerBytes = Number(el.dataset.viewerBytes) || 0;
    const total = viewerBytes + Number(el.dataset.bytes);
    let received = viewerBytes;
    const counted = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength;
        window.showDeskTransfer(received, total);
        controller.enqueue(chunk);
      },
    }));
    return new Response(counted).arrayBuffer();
  }
  const parts = window.packedDesk.model.map(encoded => {
    const str = atob(encoded);
    return Uint8Array.from(str, char => char.charCodeAt(0));
  });
  window.packedDesk.model.length = 0;
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

function addReflection(material, target, size) {
  const amount = material.userData.reflection;
  if (amount === undefined) return;
  material.customProgramCacheKey = () => "table-reflection";
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tableReflection = { value: target.texture };
    shader.uniforms.pixelSize = { value: size };
    shader.uniforms.surfaceReflectance = { value: amount };
    shader.fragmentShader =
      "uniform sampler2D tableReflection;\nuniform vec2 pixelSize;\nuniform float surfaceReflectance;\n" +
      shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
      vec3 reflected=texture2D(tableReflection,gl_FragCoord.xy/pixelSize).rgb;
      outgoingLight+=surfaceReflectance*pow(reflected,vec3(2.2));
      #include <opaque_fragment>`,
    );
  };
}

async function start() {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const loader = new GLTFLoader();
  const [{ scenes }, hand, art] = await Promise.all([
    readModel().then(bytes => loader.parseAsync(bytes, "")),
    readHand(renderer),
    createPaperArt(),
  ]);
  const stage = scenes.find((scene) => scene.userData.stage === "room");
  const paper = new Paperback(art, hand.scene);
  const camera = new PerspectiveCamera(30, 1, 0.006, 4);
  const target = new WebGLRenderTarget(1, 1, {
    colorSpace: NoColorSpace,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: false,
  });
  const viewport = new Vector2();
  let propGeometry, reflectionGeometry;
  const points = [];
  for (const scene of scenes)
    scene.traverse((object) => {
      if (!object.isPoints) return;
      if (object.userData.layer === "table_reflection")
        reflectionGeometry = object.geometry;
      else propGeometry = object.geometry;
      points.push(object);
    });
  for (const cloud of points) cloud.removeFromParent();
  const patched = new Set();
  stage.traverse((object) => {
    if (!object.isMesh) return;
    const material = object.material;
    if (material.map)
      material.map.anisotropy = Math.min(
        8,
        renderer.capabilities.getMaxAnisotropy(),
      );
    if (
      material.userData.reflection !== undefined ||
      /Pegboard|Back_wall/.test(object.name)
    )
      object.renderOrder = -3;
    if (object.userData.layer === "trays") object.renderOrder = -1;
    if (!patched.has(material)) {
      addReflection(material, target, viewport);
      patched.add(material);
    }
  });
  const props = new SplatLayer(propGeometry);
  const reflection = new SplatLayer(reflectionGeometry, true);
  const reflectionScene = new Scene();
  reflectionScene.add(reflection.mesh);
  stage.add(props.mesh, paper.group);
  let reflect = true,
    queued = 0,
    contextLost = false;
  function draw() {
    queued = 0;
    if (contextLost) return;
    if (reflect) {
      reflect = false;
      props.update(camera, viewport.x, viewport.y);
      reflection.update(camera, viewport.x, viewport.y);
      renderer.setRenderTarget(target);
      renderer.setClearColor(0, 1);
      renderer.render(reflectionScene, camera);
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x302920, 1);
    renderer.render(stage, camera);
    const { bounds, credit } = paper.viewGeometry(camera);
    game.setBounds(bounds, credit);
    canvas.dataset.ready = "true";
    document.body.classList.add("has-room");
    intro.painted();
  }
  function requestDraw() {
    if (!queued && !contextLost) queued = requestAnimationFrame(draw);
  }
  function resize() {
    const width = Math.max(1, canvas.clientWidth),
      height = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(
      Math.min(devicePixelRatio, 2, Math.sqrt(3200000 / (width * height))),
    );
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(viewport);
    target.setSize(viewport.x, viewport.y);
    frameDesk(camera, width, height);
    reflect = true;
    requestDraw();
  }
  const bookRenderer = {
    update(pose) {
      paper.setPose(pose);
      requestDraw();
    },
    reprint(number, out) {
      art.showFolio(number, out);
      paper.reprint();
    },
  };
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    contextLost = true;
    game.fallback();
  });
  canvas.addEventListener("webglcontextrestored", () => {
    contextLost = false;
    reflect = true;
    game.attach(bookRenderer);
    resize();
  });
  new ResizeObserver(resize).observe(canvas.parentElement);
  resize();
  game.attach(bookRenderer);
  draw();
}
start().catch((error) => {
  console.warn("Using the photographed desk view.", error);
  game.fallback();
});
