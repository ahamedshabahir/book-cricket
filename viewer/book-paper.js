import jacketInk from "./assets/jacket-ink.webp";
import paperGrain from "./assets/paper-grain.webp";
import { typeReady } from "./desk-type.js";

export const PRINT = { width: 640, height: 960, x: 617, y: 933, size: 42 };
export const PREVIEW_PAGE = 95;
const folioFont = `${PRINT.size}px system-ui, sans-serif`;

function canvas(width = PRINT.width, height = PRINT.height) {
  return Object.assign(document.createElement("canvas"), { width, height });
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load the desk artwork."));
    image.src = src;
  });
}

export function printFolio(context, number, out = false) {
  if (number == null) return;
  context.font = folioFont;
  context.textAlign = "right";
  context.fillStyle = out ? "#a32332" : "#282927";
  context.fillText(String(number), 0, 0);
}

export async function createPaperArt() {
  const [title, grain] = await Promise.all([
    loadImage(jacketInk),
    loadImage(paperGrain),
    typeReady,
  ]);
  const { width: w, height: h } = PRINT;
  function sheet(color) {
    const sheet = canvas(),
      c = sheet.getContext("2d");
    c.fillStyle = color;
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = "soft-light";
    c.globalAlpha = 0.32;
    c.fillStyle = c.createPattern(grain, "repeat");
    c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = 1;
    return sheet;
  }
  const cover = sheet("#f5f1e7"),
    c = cover.getContext("2d");
  c.drawImage(title, 0, 0, w, (h * 775) / 1140);
  c.fillStyle = "#ad9e846e";
  c.fillRect(20, 0, 1.4, h);
  c.fillStyle = "#fffaf0";
  c.fillRect(22, 0, 1.5, h);
  const base = sheet("#faf7ee"),
    page = canvas(),
    edges = canvas(512, 128);
  const e = edges.getContext("2d");
  e.fillStyle = "#e3dcca";
  e.fillRect(0, 0, 512, 128);
  for (let y = 0; y < 128; y += 2) {
    e.fillStyle = "rgba(95,83,66," + (0.18 + 0.1 * Math.sin(y * 7.39)) + ")";
    e.fillRect(0, y, 512, 0.7);
  }
  function showFolio(number, out) {
    const p = page.getContext("2d");
    p.drawImage(base, 0, 0);
    p.save();
    p.translate(PRINT.x, PRINT.y);
    printFolio(p, number, out);
    p.restore();
  }
  showFolio(PREVIEW_PAGE);
  return { cover, page, edges, showFolio };
}
