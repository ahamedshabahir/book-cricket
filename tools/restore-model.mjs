import { readdir, readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

const payload = new URL("../docs/payload/", import.meta.url);
const names = (await readdir(payload)).filter(name => /^part-\d+\.js$/.test(name)).sort();
const chunks = [];
for (const name of names) {
  const script = await readFile(new URL(name, payload), "utf8");
  for (const [, encoded] of script.matchAll(/window\.packedDesk\.model\.push\(("[A-Za-z0-9+/=]+")\)/g)) {
    chunks.push(Buffer.from(JSON.parse(encoded), "base64"));
  }
}
await writeFile(new URL("../Oryzo Workbench.glb", import.meta.url), gunzipSync(Buffer.concat(chunks)), { flag: "wx" });
