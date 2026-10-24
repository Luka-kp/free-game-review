// Board sounds, synthesised with the Web Audio API (no audio files):
// a short wooden "tock" for a move, a sharper double knock for a capture, etc.
import type { Move } from 'chess.js';
import { load, save } from './storage';

export type SoundName = 'move' | 'capture' | 'castle' | 'check' | 'promote' | 'end' | 'correct' | 'wrong';

let ctx: AudioContext | null = null;
let master: AudioNode | null = null;
let enabled = load('fgr:sound', true);

export const soundEnabled = () => enabled;

export function setSoundEnabled(on: boolean) {
  enabled = on;
  save('fgr:sound', on);
}

/** A piece set down on the board: a filtered noise click over a short, low body thump. */
function tock(c: BaseAudioContext, out: AudioNode, at: number, pitch = 1, bright = 1, gain = 1) {
  const n = Math.ceil(c.sampleRate * 0.03);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 6;
  const noise = c.createBufferSource();
  noise.buffer = buf;
  const band = c.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 1700 * bright * pitch;
  band.Q.value = 1.2;
  const clickGain = c.createGain();
  clickGain.gain.value = 0.9 * gain;
  noise.connect(band).connect(clickGain).connect(out);
  noise.start(at);

  const body = c.createOscillator();
  body.frequency.setValueAtTime(260 * pitch, at);
  body.frequency.exponentialRampToValueAtTime(150 * pitch, at + 0.09);
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(0.5 * gain, at + 0.003);
  env.gain.exponentialRampToValueAtTime(0.0001, at + 0.11);
  body.connect(env).connect(out);
  body.start(at);
  body.stop(at + 0.12);
}

function tone(c: BaseAudioContext, out: AudioNode, at: number, freq: number, dur: number, gain = 0.15, type: OscillatorType = 'sine') {
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(gain, at + 0.01);
  env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(env).connect(out);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

/** Schedule a sound on any audio context (offline contexts too, for testing). */
export function renderSound(c: BaseAudioContext, out: AudioNode, name: SoundName, at: number, pitch = 1) {
  switch (name) {
    case 'move':
      return tock(c, out, at, pitch);
    case 'capture':
      tock(c, out, at, pitch * 1.15, 1.6, 1.15);
      return tock(c, out, at + 0.035, pitch * 1.3, 1.8, 0.5);
    case 'castle':
      tock(c, out, at, pitch);
      return tock(c, out, at + 0.12, pitch * 1.05);
    case 'check':
      tock(c, out, at, pitch, 1.3);
      return tone(c, out, at + 0.01, 1180, 0.16, 0.12, 'triangle');
    case 'promote':
      tock(c, out, at, pitch);
      tone(c, out, at + 0.05, 660, 0.18, 0.14);
      return tone(c, out, at + 0.13, 990, 0.3, 0.14);
    case 'end':
      tone(c, out, at, 523, 0.6, 0.12);
      tone(c, out, at + 0.08, 659, 0.6, 0.1);
      return tone(c, out, at + 0.16, 784, 0.8, 0.1);
    case 'correct':
      tone(c, out, at, 880, 0.18);
      return tone(c, out, at + 0.09, 1320, 0.32);
    case 'wrong':
      tone(c, out, at, 220, 0.22, 0.18, 'triangle');
      return tone(c, out, at + 0.1, 180, 0.28, 0.15, 'triangle');
  }
}

export function play(name: SoundName, delay = 0, pitch = 1) {
  if (!enabled) return;
  try {
    if (!ctx) {
      ctx = new AudioContext();
      // Single sounds peak around 0.5–0.85; leave headroom for quick overlapping moves.
      const volume = ctx.createGain();
      volume.gain.value = 0.8;
      volume.connect(ctx.destination);
      master = volume;
    }
    if (ctx.state === 'suspended') void ctx.resume();
    renderSound(ctx, master!, name, ctx.currentTime + 0.005 + delay, pitch);
  } catch {
    // Audio unavailable: sounds are optional.
  }
}

/** The sound for a move, like chess.com: check beats promotion beats castling beats capture. */
export function playMove(move?: Move) {
  if (!move) return play('move');
  const pitch = move.color === 'w' ? 1 : 0.92; // the two sides sound slightly different
  if (move.san.includes('+') || move.san.includes('#')) play('check', 0, pitch);
  else if (move.isPromotion()) play('promote', 0, pitch);
  else if (move.isKingsideCastle() || move.isQueensideCastle()) play('castle', 0, pitch);
  else if (move.isCapture()) play('capture', 0, pitch);
  else play('move', 0, pitch);
  if (move.san.includes('#')) play('end', 0.2);
}
