import { loadImage, printFolio } from "./book-paper.js";
import { deskView } from "./desk-view.js";
import landscape from "./assets/desk-poster.webp";
import portrait from "./assets/desk-portrait.webp";
import frames from "./assets/desk-frames.json";

export function createDeskFallback(canvas, ready, failed) {
  const ctx = canvas.getContext("2d");
  const views = frames.map((frame, i) => ({
    ...frame,
    src: i ? portrait : landscape,
    clips: frame.clips.map((outline) => new Path2D(outline)),
  }));
  function draw({ lift }, number, out, setBounds) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const view = deskView(w / h);
    const shot = views[Number(view.portrait)];
    if (!shot.image) {
      if (!shot.loading)
        shot.loading = loadImage(shot.src).then((image) => {
          shot.image = image;
          ready();
        }, failed);
      return;
    }
    const d = Math.min(devicePixelRatio, 2, Math.sqrt(3200000 / (w * h)));
    if (
      canvas.width !== Math.round(w * d) ||
      canvas.height !== Math.round(h * d)
    ) {
      canvas.width = Math.round(w * d);
      canvas.height = Math.round(h * d);
    }
    // The photographs use the same fixed lens position and optical center as the 3D camera.
    const scale = Math.max(
      (h / view.span) * (shot.span / shot.height),
      w / shot.width,
      h / shot.height,
    );
    const left = (w - shot.width * scale) / 2;
    const top = (h - shot.height * scale) / 2;
    ctx.setTransform(d * scale, 0, 0, d * scale, d * left, d * top);
    const lastPose = shot.clips.length - 1;
    const pose = Math.round(lift * lastPose);
    const [sx, sy] = shot.backgrounds[Number(pose >= lastPose / 2)];
    ctx.drawImage(shot.image, sx, sy, shot.width, shot.height, 0, 0, shot.width, shot.height);
    const tile = shot.tiles[pose];
    if (tile) ctx.drawImage(shot.image, ...tile);
    const [x, y] = shot.origin;
    const [xx, xy] = shot.unitX,
      [yx, yy] = shot.unitY;
    ctx.save();
    ctx.clip(shot.clips[pose], "evenodd");
    ctx.transform(
      (xx - x) / 10,
      (xy - y) / 10,
      (yx - x) / 10,
      (yy - y) / 10,
      x,
      y,
    );
    printFolio(ctx, number, out);
    ctx.restore();
    const project = ([x, y]) => [(left + x * scale) / w, (top + y * scale) / h];
    const [x0, y0, x1, y1] = shot.bounds;
    setBounds([...project([x0, y0]), ...project([x1, y1])], shot.credit.map(project));
    return true;
  }
  return { draw };
}
