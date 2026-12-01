import {
  BOOK_PAGES,
  newInnings,
  playBall,
  randomPage,
  rightFolio,
  scorePage,
} from "./cricket.js";
import { PREVIEW_PAGE } from "./book-paper.js";
import { typeReady } from "./desk-type.js";
import { createDeskFallback } from "./desk-fallback.js";
import { playGameSound } from "./game-sound.js";

const $ = (selector) => document.querySelector(selector);
const ease = (u) => u * u * (3 - 2 * u);
const closeMs = 320, restMs = 100, liftMs = 540;

export function createGame(intro) {
  let innings = newInnings(),
    pending = null,
    scene = null,
    useFlatDesk = false;
  let started = false;
  let printed = PREVIEW_PAGE;
  let printedOut = false;
  const pose = { lift: 0, cut: cutAt(printed) };
  const button = $("#book-target");
  const developerLink = $("#developer-link");
  const playButton = $("#play-game");
  const help = $(".game-help");
  const helpButton = $("#help-button");
  function showHelp(open) {
    helpButton.setAttribute("aria-expanded", String(open));
  }
  help.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") showHelp(true);
  });
  help.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") showHelp(false);
  });
  helpButton.addEventListener("focus", () => {
    if (helpButton.matches(":focus-visible")) showHelp(true);
  });
  helpButton.addEventListener("blur", () => showHelp(false));
  helpButton.addEventListener("click", () => showHelp(helpButton.getAttribute("aria-expanded") === "false"));
  document.addEventListener("pointerdown", (event) => {
    if (!help.contains(event.target)) showHelp(false);
  });
  const deliveries = $("#deliveries");
  const total = $("#innings-total");
  const stage = $("#table-stage");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  function cutAt(folio) {
    return 0.14 + (0.65 * folio) / BOOK_PAGES;
  }
  function setBounds([left, top, right, bottom], credit) {
    stage.style.setProperty("--book-right", right * 100 + "%");
    stage.style.setProperty("--book-top", top * 100 + "%");
    Object.assign(button.style, {
      left: left * 100 + "%",
      top: top * 100 + "%",
      width: (right - left) * 100 + "%",
      height: (bottom - top) * 100 + "%",
    });
    const xs = credit.map(([x]) => x), ys = credit.map(([, y]) => y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys);
    const width = Math.max(...xs) - x0, height = Math.max(...ys) - y0;
    const polygon = credit.map(([x, y]) =>
      `${(x - x0) / width * 100}% ${(y - y0) / height * 100}%`,
    );
    Object.assign(developerLink.style, {
      left: x0 * 100 + "%",
      top: y0 * 100 + "%",
      width: width * 100 + "%",
      height: height * 100 + "%",
      clipPath: `polygon(${polygon.join(", ")})`,
    });
    developerLink.hidden = false;
  }
  function render() {
    if (scene) scene.update(pose);
    else if (useFlatDesk && flat.draw(pose, printed, printedOut, setBounds)) {
      document.body.classList.remove("has-room");
      intro.painted();
    }
  }
  const flat = createDeskFallback($("#flat-desk"), render, () => {
    if (useFlatDesk) intro.failed();
  });
  function print(number, out = false) {
    if (number === printed && out === printedOut) return;
    printed = number;
    printedOut = out;
    pose.cut = cutAt(number);
    scene?.reprint(number, out);
  }
  function fitScore() {
    deliveries.tabIndex = deliveries.scrollHeight > deliveries.clientHeight ? 0 : -1;
    deliveries.scrollTop = deliveries.scrollHeight;
  }
  new ResizeObserver(fitScore).observe(deliveries);
  document.fonts.ready.then(fitScore);
  function showScore() {
    // Keep each run with its following sign when the handwriting wraps.
    deliveries.textContent = innings.balls
      .filter((ball) => !ball.out)
      .map((ball) => `${ball.runs}\u00a0+`)
      .join(" ");
    if (innings.out) {
      const zero = document.createElement("span");
      zero.className = "wicket";
      zero.textContent = "0";
      if (deliveries.textContent) deliveries.append(" ");
      deliveries.append(zero);
    }
    total.hidden = !innings.out;
    total.textContent = innings.out ? `\u00a0=\u00a0${innings.runs}` : "";
    stage.classList.toggle("innings-over", innings.out);
    playButton.hidden = started && !innings.out;
    playButton.textContent = innings.out ? "Start Again" : "Start Game";
    button.disabled = !started || innings.out;
    fitScore();
    button.setAttribute(
      "aria-label",
      "Lift the book corner",
    );
    button.setAttribute("aria-disabled", String(button.disabled || Boolean(pending)));
    const last = innings.balls.at(-1);
    $("#announcement").textContent = last
      ? "Right page " +
        rightFolio(last) +
        ". Scoring page " +
        last.previous +
        ". " +
        (last.out ? "Out. Final score " : "Scored " + last.runs + ". Total ") +
        innings.runs +
        " from " +
        innings.balls.length +
        (innings.balls.length === 1 ? " ball." : " balls.")
      : started ? "First ball." : "Ready to play.";
  }
  function finish() {
    print(rightFolio(pending), pending.out);
    innings = playBall(innings, pending.page);
    pending = null;
    pose.lift = 1;
    showScore();
    if (innings.out) {
      playButton.focus({ preventScroll: true });
      playGameSound("bell");
    }
    render();
  }
  function play() {
    if (stage.inert || !started || pending || innings.out) return;
    const leadMs = pose.lift > 0 ? closeMs : 0;
    const holdMs = leadMs ? restMs : 0;
    pending = scorePage(randomPage());
    button.setAttribute("aria-disabled", "true");
    const closeFirst = leadMs > 0 && !reducedMotion.matches;
    playGameSound(closeFirst ? "close" : "open");
    if (reducedMotion.matches) {
      finish();
      return;
    }
    let openingSoundDue = closeFirst;
    // Start on the animation clock. The browser can timestamp a frame before
    // the input handler that requested it has finished.
    let start;
    function tick(now) {
      start ??= now;
      const elapsed = now - start;
      if (elapsed >= leadMs + holdMs + liftMs || reducedMotion.matches) {
        finish();
        return;
      }
      if (elapsed < leadMs) {
        pose.lift = 1 - ease(elapsed / leadMs);
      } else {
        if (openingSoundDue && elapsed >= leadMs + holdMs) {
          playGameSound("open");
          openingSoundDue = false;
        }
        print(rightFolio(pending), pending.out);
        pose.lift = ease(Math.max(0, elapsed - leadMs - holdMs) / liftMs);
      }
      render();
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
  function startInnings() {
    if (stage.inert || pending || (started && !innings.out)) return;
    innings = newInnings();
    started = true;
    showScore();
    button.focus({ preventScroll: true });
    play();
  }
  playButton.addEventListener("click", startInnings);
  let playedOnPress = false;
  button.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    playedOnPress = true;
    play();
  });
  button.addEventListener("pointercancel", () => {
    playedOnPress = false;
  });
  button.addEventListener("click", (event) => {
    // Keyboard and assistive activation also work without a preceding press.
    if (!playedOnPress || event.detail === 0) play();
    playedOnPress = false;
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") showHelp(false);
    if (event.target === helpButton) return;
    if (stage.inert || event.altKey || event.ctrlKey || event.metaKey) return;
    const space = event.code === "Space" || event.key === " ";
    if (event.target === deliveries) return;
    if (event.target === button || event.target === playButton) {
      if (event.repeat && (space || event.key === "Enter"))
        event.preventDefault();
      return;
    }
    if (
      !space ||
      event.target?.closest?.("a,input,textarea,select,[contenteditable]")
    )
      return;
    event.preventDefault();
    if (!event.repeat) {
      if (started && !innings.out) play();
      else startInnings();
    }
  });
  window.addEventListener("resize", () => {
    if (!scene) render();
  });
  showScore();
  return {
    setBounds,
    attach(next) {
      useFlatDesk = false;
      scene = next;
      scene.reprint(printed, printedOut);
      render();
    },
    async fallback() {
      scene = null;
      await typeReady;
      if (scene) return;
      useFlatDesk = true;
      render();
    },
  };
}
