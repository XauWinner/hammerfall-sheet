// audio.js — small synthesized rink sounds (no audio files): the granite
// click of a take-out, brush scrub while sweeping, a low slide rumble.
// Everything is created on the first user gesture; failures stay silent.

let ctx = null;
let master = null;
let muted = false;
let rumble = null;
let scrub = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  } catch { ctx = null; }
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.5;
  return muted;
}
export const isMuted = () => muted;

/** Granite on granite: a short bright click, louder with the impact. */
export function click(impact) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(1900 + Math.min(900, impact * 4), t);
  osc.frequency.exponentialRampToValueAtTime(700, t + 0.07);
  gain.gain.setValueAtTime(Math.min(0.6, 0.08 + impact / 420), t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
  osc.connect(gain).connect(master);
  osc.start(t); osc.stop(t + 0.12);
}

function noiseLoop(freq, type) {
  const len = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer; src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = type; filter.frequency.value = freq;
  const gain = ctx.createGain(); gain.gain.value = 0;
  src.connect(filter).connect(gain).connect(master);
  src.start();
  return gain;
}

/** Continuous slide/sweep bed, driven each frame from the game state. */
export function setSlide(speed, sweeping) {
  if (!ctx) return;
  if (!rumble) { rumble = noiseLoop(140, 'lowpass'); scrub = noiseLoop(2600, 'bandpass'); }
  const t = ctx.currentTime;
  rumble.gain.setTargetAtTime(muted ? 0 : Math.min(0.16, speed / 2600), t, 0.08);
  scrub.gain.setTargetAtTime(muted || !sweeping ? 0 : 0.11, t, 0.05);
}

/** A soft two-note chime when an end is scored. */
export function chime(good) {
  if (!ctx || muted) return;
  const notes = good ? [660, 880] : [440, 330];
  notes.forEach((f, i) => {
    const t = ctx.currentTime + i * 0.14;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine'; osc.frequency.value = f;
    gain.gain.setValueAtTime(0.16, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    osc.connect(gain).connect(master);
    osc.start(t); osc.stop(t + 0.42);
  });
}
