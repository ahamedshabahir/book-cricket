import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { context } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const server = await context({
  absWorkingDir: root,
  entryPoints: { index: "viewer/template.html", workbench: "viewer/room.js" },
  outdir: root,
  bundle: true,
  format: "esm",
  loader: { ".webp": "dataurl", ".glb": "binary" },
  write: false,
  plugins: [
    {
      name: "workbench-page",
      setup(build) {
        build.onLoad({ filter: /template\.html$/ }, async ({ path }) => {
          const stylesPath = fileURLToPath(
            new URL("../viewer/game.css", import.meta.url),
          );
          const loaderPath = fileURLToPath(new URL("../viewer/dev-loader.js", import.meta.url));
          const modelPath = fileURLToPath(new URL("../Oryzo Workbench.glb", import.meta.url));
          const [template, gameStyles, loader, model] = await Promise.all([
            readFile(path, "utf8"),
            readFile(stylesPath, "utf8"),
            readFile(loaderPath, "utf8"),
            stat(modelPath),
          ]);
          const contents = template
            .replace("/* GAME_STYLES */", () => gameStyles)
            .replace(
              'id="model"',
              `id="model" data-url="/Oryzo%20Workbench.glb" data-bytes="${model.size}"`,
            )
            .replace("<!-- MODEL -->", "")
            .replace("/* VIEWER */", () => loader);
          return { contents, loader: "copy", watchFiles: [path, stylesPath, loaderPath, modelPath] };
        });
      },
    },
  ],
});

await server.watch();
const { port } = await server.serve({
  host: "127.0.0.1",
  port: 5173,
  servedir: root,
});
console.log(`Oryzo workbench dev server: http://127.0.0.1:${port}/`);
