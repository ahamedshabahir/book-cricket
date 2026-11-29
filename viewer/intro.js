import notePaper from "./assets/score-note.webp";
import { typeReady } from "./desk-type.js";

export function createIntro() {
  const overlay = document.querySelector("#desk-intro");
  const book = overlay.querySelector(".intro-book");
  const stage = document.querySelector("#table-stage");
  const paper = stage.querySelector(".note-paper");
  const meter = overlay.querySelector("#desk-progress");
  const percent = overlay.querySelector("#load-percent");
  paper.src = notePaper;
  const artworkReady = Promise.all([
    typeReady,
    paper.decode().catch(() => {
      paper.hidden = true;
      paper.parentElement.classList.add("plain-paper");
    }),
  ]);
  let firstPaint = false;
  let loadFailed = false;

  async function painted() {
    if (firstPaint || loadFailed) return;
    firstPaint = true;
    await artworkReady;
    await Promise.allSettled(book.getAnimations().map(animation => animation.finished));
    if (loadFailed) return;
    stage.setAttribute("aria-busy", "false");
    // Give the selected renderer a paint behind the opaque sheet before uncovering it.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (loadFailed) return;
    // A rendered fallback also completes the desk when WebGL is unavailable.
    meter.value = 100;
    percent.textContent = "100%";
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      await overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 360, easing: "ease-in-out", fill: "forwards",
      }).finished.catch(() => {});
    }
    if (loadFailed) return;
    overlay.hidden = true;
    stage.inert = false;
  }
  function failed() {
    loadFailed = true;
    document.body.classList.add("load-failed");
    overlay.getAnimations().forEach(animation => animation.cancel());
    overlay.hidden = false;
    stage.inert = true;
    stage.setAttribute("aria-busy", "true");
  }
  return { painted, failed };
}
