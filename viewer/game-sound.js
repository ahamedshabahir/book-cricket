import opening from "./assets/page-open.wav" with { type: "bytes" };
import closing from "./assets/page-close.wav" with { type: "bytes" };
import bell from "./assets/classroom-bell.wav" with { type: "bytes" };

const recordings = { open: opening, close: closing, bell };
let context;
const buffers = new Map();

export async function playGameSound(name) {
  if (document.hidden) return;
  const triggered = performance.now();
  try {
    context ??= new AudioContext();
    // Resume in the input handler so touch and keyboard can both unlock audio.
    const ready = context.state === "running" ? undefined : context.resume();
    if (!buffers.has(name)) {
      const bytes = recordings[name];
      buffers.set(name, context.decodeAudioData(bytes.slice().buffer));
    }
    const [buffer] = await Promise.all([buffers.get(name), ready]);
    const offset = (performance.now() - triggered) / 1000;
    if (offset >= buffer.duration || document.hidden) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.onended = () => source.disconnect();
    source.start(0, offset);
  } catch {
    // Audio is optional when browser playback is unavailable.
  }
}
