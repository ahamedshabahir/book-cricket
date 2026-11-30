# Book Cricket

[Play Book Cricket on GitHub Pages](https://ahamedshabahir.github.io/book-cricket/).

Once the desk appears, choose **Start Game** at the bottom center. The hand rests on the closed book and lifts the corner as soon as play begins. Tap the paperback or press **Space** for each following delivery. The left hand lifts the corner to reveal the odd-numbered right page of a spread in a 160-page book. The preceding even page supplies the runs. A visible **95** scores **4** from page 94. A visible **129** scores **1** because page 128 ends in eight. A visible **31** ends the innings because page 30 ends in zero. The book prints the wicket page in red, and the scorecard writes the last zero in red before adding the total, for example **6 + 2 + 0 = 8**. At the wicket, the score note moves to the center and shows the total. Choose **Start Again** beneath it for a fresh innings.

Run `npm ci` and `npm run build` in a fresh clone. Open the generated `index.html` for offline play. To use the local dev server, run `node tools/restore-model.mjs` once if the model is missing, then run `npm run dev` and open [localhost](http://127.0.0.1:5173/#play). Start Game and Start Again begin with a fresh scorecard. Reloading returns to the closed book. The offline file embeds the Draco and Basis Universal decoders. Browsers without WebGL play the same gesture from rendered frames.

For Cloudflare Pages, use `npm run build` and set the build output directory to `dist`. For Cloudflare Workers Builds, use `npm run build` and `npx wrangler deploy`. The Wrangler configuration serves `dist` for the Worker named `book-cricket`. Set `SITE_URL` to the public game URL to generate absolute Open Graph URLs.

The hand uses the supplied scan, mirrored to the left, rigged with 17 joints, and articulated against the turning paper. Each finger bends independently. The thumb supports the page from underneath while the index finger guides the curl. The skin and forearm retain the scan’s photographic texture. The book cover and paper grain use the supplied book photographs. The hand source is **Hand** by **omoideshabou**, licensed under CC BY 4.0. [Original model](https://sketchfab.com/3d-models/hand-449d176471b9484fae0f5cf3d72178a4) · [License](https://creativecommons.org/licenses/by/4.0/)

## The workbench

The repository includes the packed runtime workbench model in the Pages build under `docs/`. The raw 3D authoring inputs, Blender scene, and standalone model exports are local project files.

This edition of Lusion’s Oryzo workbench removes the round cork coaster, orange utility knife, and eraser. The pencil sits higher on the desk with a single paperclip nearby. The desk textures carry their soft shadows and the wood grain where the eraser used to sit. The pen uses its original captured color, directional highlights, and cast shadow. The takeaway cup sits directly on the cutting mat in the separate coffee scene. [Original Oryzo project](https://oryzo.ai/)

## Open the set

| File | Use |
| --- | --- |
| [Oryzo Workbench.blend](Oryzo%20Workbench.blend) | Editable room and animated Book Cricket scene with packed textures, Gaussian props, and an Eevee reflection pass. |
| [index.html](index.html) | Standalone game with the room, hand, paperback artwork, and renderer embedded. |
| [Book and hand.glb](Book%20and%20hand.glb) | Animated paperback and left-hand grip at page 95, with Draco geometry and six embedded KTX2 textures. |
| [Page-turning hand](viewer/assets/page-hand.glb) | The supplied hand adapted to a left grip, with Draco geometry and embedded KTX2 maps for the skin, forearm, and nail roughness. |
| [Oryzo Workbench.glb](Oryzo%20Workbench.glb) | Portable glTF scene with the meshes, full Gaussian data, five cameras, and embedded materials. Full prop rendering uses the Khronos Gaussian splatting extension. [Extension specification](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_gaussian_splatting) |

[Preview four views of the finished set](Workbench%20preview.jpg)

Blender opens on **Book Cricket**. Play the timeline for the corner lift. In the separate **Workbench** scene, frames **1**, **2**, and **3** select its three camera markers. The scene selector also contains **Workbench with coffee** and **Opening composition**. Use Material Preview or Rendered shading to see the captured props and textures. Move the active camera to update the props’ view-dependent color and depth order. Render with **F12** to include the separate reflection pass.

## How the set is built

The wooden desk, green cutting mat, two perforated pegboards, back wall, tray fronts, and three-part coffee cup are polygon meshes. The pencil, paperclip, stylus, keyboard, game controller, and wall organizers use **60,600 Gaussians** from the original prop capture. The tabletop reflections use a separate capture. A matching strip of mat and wood fills the knife’s footprint in that capture.

The opening shot uses an overhead render of the revised spatial workbench. The other four views use the spatial workbench. The desk materials include baked studio lighting, restored grid and ruler markings, and wood grain beneath the removed knife. The coffee setup includes a baked contact shadow for the cup in its seated position.

The original `.buf` meshes, `.sog` captures, texture maps, and camera tracks are in [source/oryzo](source/oryzo). The portable material bakes are in [source/materials](source/materials). The GLB stores its reflection capture in a separate auxiliary scene for compositing.

## Rebuild from the included sources

The model builder uses Python 3 with NumPy and Pillow. The browser build uses Node.js. Rebuilding the Blender project also uses the Khronos `ktx` CLI to unpack the KTX2 maps for native Blender materials. From this directory, run the following commands as needed.

```sh
python3 tools/build_model.py
npm ci
npm run build
blender --background --factory-startup --python-exit-code 1 --python tools/build_blender.py
```

The standalone viewer includes Three.js under the MIT license. The original Oryzo artwork and room assets are credited to Lusion.

The [blank score note](viewer/assets/score-note.webp) was generated with the built-in imagegen tool. The live score is set in Caveat.

<details><summary>Score note artwork prompt</summary>

Overhead photograph of a blank piece of off-white ruled notebook paper with a small silver paperclip at its upper left, ragged spiral perforations along its left edge and a torn lower edge. Horizontal paper, width to height 1.48, fine faint blue horizontal ruling, subtle paper fibers, gentle daylight from upper right. Level, flat, all edges visible, tightly framed isolated transparent cutout. No lettering, numbers, writing, margin stripe, or other objects.

</details>
