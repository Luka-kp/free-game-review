// Board sounds: real recordings of pieces on a wooden board ("Chess Puzzle Blitz SFX"
// by el_boss on Freesound, CC0) plus a few synthesised chimes for notifications.
import type { Move } from 'chess.js';
import { load, save } from './storage';

export type SoundName =
  | 'move'
  | 'capture'
  | 'castle'
  | 'check'
  | 'promote'
  | 'end'
  | 'start'
  | 'correct'
  | 'wrong';

type Sample = 'move' | 'capture' | 'castle' | 'start';

// Per-recording level and lead-in silence, measured from the files, so every
// sound starts instantly and they sit at similar loudness.
const SAMPLES: Record<Sample, { gain: number; offset: number }> = {
  move: { gain: 2.5, offset: 0.006 },
  capture: { gain: 0.9, offset: 0.009 },
  castle: { gain: 3, offset: 0.015 },
  start: { gain: 1.1, offset: 0.035 },
};

let ctx: AudioContext | null = null;
let volumeNode: GainNode | null = null;
const buffers: Partial<Record<Sample, AudioBuffer>> = {};
let loading: Promise<void> | null = null;
let enabled = load('fgr:sound', true);
let volume = load('fgr:volume', 0.8);

export const soundEnabled = () => enabled;
export const soundVolume = () => volume;

export function setSoundEnabled(on: boolean) {
  enabled = on;
  save('fgr:sound', on);
}

/** 0..1 */
export function setSoundVolume(v: number) {
  volume = v;
  save('fgr:volume', v);
  if (volumeNode) volumeNode.gain.value = v;
}

function audio(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
    volumeNode = ctx.createGain();
    volumeNode.gain.value = volume;
    volumeNode.connect(ctx.destination);
  }
  return ctx;
}

/** Fetch and decode the recordings. Safe to call repeatedly. */
export function preloadSounds(): Promise<void> {
  loading ??= (async () => {
    const c = audio();
    await Promise.all(
      (Object.keys(SAMPLES) as Sample[]).map(async (name) => {
        const res = await fetch(`${import.meta.env.BASE_URL}sounds/${name}.mp3`);
        buffers[name] = await c.decodeAudioData(await res.arrayBuffer());
      }),
    );
  })().catch(() => {
    loading = null; // try again next time
  });
  return loading;
}

function sample(c: AudioContext, name: Sample, at: number, rate = 1, gain = 1) {
  const buffer = buffers[name];
  if (!buffer) return;
  const src = c.createBufferSource();
  src.buffer = buffer;
  // A touch of random pitch so repeated moves don't sound mechanical.
  src.playbackRate.value = rate * (0.97 + Math.random() * 0.06);
  const g = c.createGain();
  g.gain.value = SAMPLES[name].gain * gain;
  src.connect(g).connect(volumeNode!);
  src.start(at, SAMPLES[name].offset);
}

function tone(c: AudioContext, at: number, freq: number, dur: number, gain = 0.15, type: OscillatorType = 'sine') {
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(gain, at + 0.01);
  env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(env).connect(volumeNode!);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

function schedule(c: AudioContext, name: SoundName, at: number, rate: number) {
  switch (name) {
    case 'move':
    case 'capture':
    case 'castle':
    case 'start':
      return sample(c, name, at, rate);
    case 'check':
      // A sharp clack with a short ring on top, so a check is unmistakable
      // (a pitched-up capture alone was easy to take for a capture).
      sample(c, 'capture', at, rate * 1.12);
      tone(c, at + 0.015, 1568, 0.16, 0.035, 'triangle');
      return tone(c, at + 0.015, 2349, 0.1, 0.015);
    case 'promote':
      sample(c, 'move', at, rate);
      tone(c, at + 0.06, 660, 0.18, 0.12);
      return tone(c, at + 0.14, 990, 0.3, 0.12);
    case 'end':
      tone(c, at, 523, 0.6, 0.1);
      tone(c, at + 0.08, 659, 0.6, 0.08);
      return tone(c, at + 0.16, 784, 0.8, 0.08);
    case 'correct':
      tone(c, at, 880, 0.18);
      return tone(c, at + 0.09, 1320, 0.32);
    case 'wrong':
      tone(c, at, 220, 0.22, 0.18, 'triangle');
      return tone(c, at + 0.1, 180, 0.28, 0.15, 'triangle');
  }
}

export function play(name: SoundName, delay = 0, rate = 1) {
  if (!enabled || volume === 0) return;
  try {
    const c = audio();
    if (c.state === 'suspended') void c.resume();
    const go = () => schedule(c, name, c.currentTime + delay, rate);
    if (buffers.move) go();
    else void preloadSounds().then(go);
  } catch {
    // Audio unavailable: sounds are optional.
  }
}

/** The sound for a move, like chess.com: check beats promotion beats castling beats capture. */
export function playMove(move?: Move) {
  if (!move) return play('move');
  const rate = move.color === 'w' ? 1 : 0.94; // the two sides sound slightly different
  if (move.san.includes('+') || move.san.includes('#')) play('check', 0, rate);
  else if (move.isPromotion()) play('promote', 0, rate);
  else if (move.isKingsideCastle() || move.isQueensideCastle()) play('castle', 0, rate);
  else if (move.isCapture()) play('capture', 0, rate);
  else play('move', 0, rate);
  if (move.san.includes('#')) play('end', 0.25);
}
