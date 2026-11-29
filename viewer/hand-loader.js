import { LoadingManager } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import dracoWorker from "three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js" with { type: "bytes" };
import dracoWasm from "three/examples/jsm/libs/draco/gltf/draco_decoder.wasm" with { type: "bytes" };
import basisWorker from "three/examples/jsm/libs/basis/basis_transcoder.js" with { type: "bytes" };
import basisWasm from "three/examples/jsm/libs/basis/basis_transcoder.wasm" with { type: "bytes" };
import hand from "./assets/page-hand.glb";

// File URLs and the development server use the same locally bundled decoders.
export async function readHand(renderer) {
  const codecs = new Map();
  for (const [name, bytes] of [
    ["draco_wasm_wrapper.js", dracoWorker],
    ["draco_decoder.wasm", dracoWasm],
    ["basis_transcoder.js", basisWorker],
    ["basis_transcoder.wasm", basisWasm],
  ]) {
    const type = name.endsWith(".wasm")
      ? "application/wasm"
      : "text/javascript";
    codecs.set(
      "hand-codecs/" + name,
      URL.createObjectURL(new Blob([bytes], { type })),
    );
  }
  const manager = new LoadingManager().setURLModifier(
    (url) => codecs.get(url) ?? url,
  );
  const draco = new DRACOLoader(manager)
    .setDecoderPath("hand-codecs/")
    .setWorkerLimit(2);
  const ktx = new KTX2Loader(manager)
    .setTranscoderPath("hand-codecs/")
    .setWorkerLimit(2)
    .detectSupport(renderer);
  try {
    return await new GLTFLoader(manager)
      .setDRACOLoader(draco)
      .setKTX2Loader(ktx)
      .parseAsync(
        hand.buffer.slice(hand.byteOffset, hand.byteOffset + hand.byteLength),
        "",
      );
  } finally {
    draco.dispose();
    ktx.dispose();
    for (const url of codecs.values()) URL.revokeObjectURL(url);
  }
}
