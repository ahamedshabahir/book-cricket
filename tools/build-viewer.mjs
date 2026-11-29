import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const root = new URL("../", import.meta.url);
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
  readFile(new URL("Oryzo Workbench.glb", root)),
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
const siteUrl = process.env.SITE_URL ? new URL(process.env.SITE_URL) : null;
if (siteUrl) {
  if (!["http:", "https:"].includes(siteUrl.protocol) || siteUrl.search || siteUrl.hash || siteUrl.username || siteUrl.password) {
    throw new Error("SITE_URL must be a public HTTP(S) URL without credentials, a query, or a fragment.");
  }
  if (!siteUrl.pathname.endsWith("/")) siteUrl.pathname += "/";
}
// Parser-blocking markers run only after their payload has arrived. This lets
// the same portable HTML report real progress over HTTP and from disk.
function packGame(model, viewer) {
  const blocks = ['<script>window.packedDesk = {model: [], viewer: []};</script>'];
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
      blocks.push(`<script>window.packedDesk.${key}.push(${literal});window.showDeskTransfer(${received},${total});document.currentScript.remove();</script>`);
    }
  }
  blocks.push(`<script>
    const gameScript = document.createElement("script");
    gameScript.textContent = window.packedDesk.viewer.join("");
    window.packedDesk.viewer.length = 0;
    document.body.append(gameScript);
    gameScript.remove();
  </script>`);
  return blocks.join("\n");
}
const html = template
  .replace(/(property="og:(?:url|image)" content=")(\.\/[^"]*)/g, (tag, attribute, path) =>
    siteUrl ? attribute + new URL(path, siteUrl).href.replaceAll("&", "&amp;").replaceAll('"', "&quot;") : tag,
  )
  .replace("./viewer/assets/book-cricket-icon.png", () => "data:image/png;base64," + favicon.toString("base64"))
  .replace("/* GAME_STYLES */", () => gameStyles)
  .replace("<!-- MODEL -->", "")
  .replace("<script>/* VIEWER */</script>", () =>
    packGame(model, `/*! ${license} */\n${bundle.outputFiles[0].text}`),
  );
await writeFile(new URL("index.html", root), html);
console.log(
  `Built standalone viewer · ${(Buffer.byteLength(html) / 1048576).toFixed(1)} MiB`,
);
