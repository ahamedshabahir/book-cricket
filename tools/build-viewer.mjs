import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { unpackWorkbench } from "./restore-model.mjs";

const root = new URL("../", import.meta.url);
const modelPath = new URL("Oryzo Workbench.glb", root);
async function readWorkbench() {
  try {
    return await readFile(modelPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return unpackWorkbench();
  }
}
async function offlineStyles() {
  const [css, handwritingLicense] = await Promise.all([
    readFile(new URL("viewer/game.css", root), "utf8"),
    readFile(new URL("viewer/assets/caveat-OFL.txt", root), "utf8"),
  ]);
  const result = await build({
    stdin: { contents: css, loader: "css", resolveDir: fileURLToPath(root) },
    bundle: true,
    minify: true,
    write: false,
    loader: { ".ttf": "dataurl", ".webp": "dataurl" },
  });
  return result.outputFiles[0].text + "\n/*\n" + handwritingLicense + "\n*/";
}
const [template, favicon, gameStyles, model, license, bundle] = await Promise.all([
  readFile(new URL("viewer/template.html", root), "utf8"),
  readFile(new URL("viewer/assets/book-cricket-icon.png", root)),
  offlineStyles(),
  readWorkbench(),
  readFile(new URL("node_modules/three/LICENSE", root), "utf8"),
  build({
    entryPoints: [fileURLToPath(new URL("viewer/room.js", root))],
    bundle: true,
    format: "iife",
    loader: { ".webp": "dataurl", ".glb": "binary" },
    target: "es2021",
    minify: true,
    legalComments: "inline",
    write: false,
  }),
]);
const publicUrl = process.env.SITE_URL || process.env.CF_PAGES_URL;
const siteUrl = publicUrl ? new URL(publicUrl) : null;
if (siteUrl) {
  if (!["http:", "https:"].includes(siteUrl.protocol) || siteUrl.search || siteUrl.hash || siteUrl.username || siteUrl.password) {
    throw new Error("SITE_URL must be a public HTTP(S) URL without credentials, a query, or a fragment.");
  }
  if (!siteUrl.pathname.endsWith("/")) siteUrl.pathname += "/";
}
// Parser-blocking markers run only after their payload has arrived. This lets
// the same portable HTML report real progress over HTTP and from disk.
function packGame(model, viewer) {
  const setup = '<script>window.packedDesk = {model: [], viewer: []};</script>';
  const blocks = [];
  const modelText = gzipSync(model, { level: 9 }).toString("base64");
  const total = modelText.length + Buffer.byteLength(viewer);
  let received = 0;
  // A multiple of four keeps each base64 model chunk independently decodable.
  const chunkSize = 256 * 1024;
  for (const [key, source] of [["model", modelText], ["viewer", viewer]]) {
    for (let start = 0; start < source.length; start += chunkSize) {
      const chunk = source.slice(start, start + chunkSize);
      received += Buffer.byteLength(chunk);
      const literal = JSON.stringify(chunk).replaceAll("<", "\\u003c");
      blocks.push(`window.packedDesk.${key}.push(${literal});window.showDeskTransfer(${received},${total});`);
    }
  }
  const start = `<script>
    const gameScript = document.createElement("script");
    gameScript.textContent = window.packedDesk.viewer.join("");
    window.packedDesk.viewer.length = 0;
    document.body.append(gameScript);
    gameScript.remove();
  </script>`;
  return { setup, blocks, start };
}
const shell = template
  .replace(/(property="og:(?:url|image)" content=")(\.\/[^"]*)/g, (tag, attribute, path) =>
    siteUrl ? attribute + new URL(path, siteUrl).href.replaceAll("&", "&amp;").replaceAll('"', "&quot;") : tag,
  )
  .replace("./viewer/assets/book-cricket-icon.png", () => "data:image/png;base64," + favicon.toString("base64"))
  .replace("/* GAME_STYLES */", () => gameStyles)
  .replace("<!-- MODEL -->", "");
const { setup, blocks, start } = packGame(model, `/*! ${license} */\n${bundle.outputFiles[0].text}`);
const render = (scripts) => shell.replace("<script>/* VIEWER */</script>", () =>
  [setup, ...scripts, start].join("\n"),
);
const html = render(blocks.map(block => `<script>${block}document.currentScript.remove();</script>`));
await writeFile(new URL("index.html", root), html);
console.log(
  `Built standalone viewer · ${(Buffer.byteLength(html) / 1048576).toFixed(1)} MiB`,
);

// Host the large game payload in small assets under the CDN's per-file limit.
const output = new URL("dist/", root);
await Promise.all([
  mkdir(new URL("payload/", output), { recursive: true }),
  mkdir(new URL("viewer/assets/", output), { recursive: true }),
]);
const scripts = [];
const files = [];
for (let i = 0; i < blocks.length; i += 8) {
  const filename = `payload/part-${String(scripts.length).padStart(2, "0")}.js`;
  scripts.push(`<script src="./${filename}"></script>`);
  files.push(writeFile(new URL(filename, output), blocks.slice(i, i + 8).join("\n")));
}
for (const file of ["apple-touch-icon.png", "book-cricket-social.jpg"]) {
  const asset = `viewer/assets/${file}`;
  files.push(copyFile(new URL(asset, root), new URL(asset, output)));
}
await Promise.all([...files, writeFile(new URL("index.html", output), render(scripts))]);
console.log("Built hosted site in dist/");
