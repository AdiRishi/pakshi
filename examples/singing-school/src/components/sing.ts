/**
 * Mayamalavagowla, the raga of the first lesson and of early morning. `ratio` is to sa, in just
 * intonation, as a voice sings it against a tambura.
 */
export const swaras = [
  { name: "sa", tamil: "ஸ", ratio: 1 },
  { name: "ri", tamil: "ரி", ratio: 16 / 15 },
  { name: "ga", tamil: "க", ratio: 5 / 4 },
  { name: "ma", tamil: "ம", ratio: 4 / 3 },
  { name: "pa", tamil: "ப", ratio: 3 / 2 },
  { name: "da", tamil: "த", ratio: 8 / 5 },
  { name: "ni", tamil: "நி", ratio: 15 / 8 },
] as const;

const SA = 196;
const SECONDS = 1.6;

let context: AudioContext | undefined;

/** One sung note: a few harmonics that swell and fade, with a little movement in the pitch. */
export function sing(ratio: number) {
  context ??= new AudioContext();
  const { currentTime: now, destination } = context;
  const breath = context.createGain();
  breath.gain.setValueAtTime(0, now);
  breath.gain.linearRampToValueAtTime(0.22, now + 0.09);
  breath.gain.exponentialRampToValueAtTime(0.001, now + SECONDS);
  breath.connect(destination);

  const movement = context.createOscillator();
  movement.frequency.value = 5.2;
  movement.start(now);
  movement.stop(now + SECONDS);

  for (const [harmonic, loudness] of [1, 0.5, 0.32, 0.14, 0.08].entries()) {
    const voice = context.createOscillator();
    const level = context.createGain();
    const depth = context.createGain();
    voice.frequency.value = SA * ratio * (harmonic + 1);
    depth.gain.value = voice.frequency.value * 0.006;
    level.gain.value = loudness;
    movement.connect(depth).connect(voice.frequency);
    voice.connect(level).connect(breath);
    voice.start(now);
    voice.stop(now + SECONDS);
  }
}
