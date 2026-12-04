import { builtins, clamp, expressionName, moodNames, normalizeExpression, numbers } from './eye-dsl.mjs';
import { MAX_ANIMATION_MS, normalizeAnimation } from './animation-dsl.mjs';

// One list for the simulator tools and the standalone preview, so the two surfaces accept the same calls.
export const morphNames = ['idle', 'speaking', 'thinking', 'pet', 'volume', 'brightness', 'rain', 'sun', 'lamp', 'wifi', 'mute', 'qr'];
// Gestures play over whatever pose is showing, then hand it back unchanged.
export const gestureDefaults = { blink: 240, double_blink: 560, wink_left: 560, wink_right: 560, look: 1400, nod: 720, shake: 760,
  squint: 1200, widen: 900, roll_eyes: 1150, hop: 640, tilt: 950, laugh: 900, droop: 1300, beat: 300, ponder: 1150, eager: 950, raise: 420, dip: 520 };
export const gestureNames = Object.keys(gestureDefaults);
export const MAX_SEQUENCE_STEPS = 8;

const GAZE_X = 30, GAZE_Y = 24;
const MIRRORED = ['rotationDeg', 'offsetX', 'gazeX', 'topLidAngleDeg', 'bottomLidAngleDeg'];
const finite = (value, fallback, low, high) => clamp(typeof value === 'number' && Number.isFinite(value) ? value : fallback, low, high);
const channels = (hex) => [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
const mixHex = (from, to, t) => `#${channels(from).map((value, i) => Math.round(value + (channels(to)[i] - value) * t)
  .toString(16).padStart(2, '0')).join('')}`;

function flip(eye) {
  const out = { ...eye };
  for (const key of MIRRORED) if (typeof out[key] === 'number') out[key] = out[key] ? -out[key] : 0;
  if (out.path) out.path = out.path.map(([op, ...values]) => [op, ...values.map((v, i) => i % 2 ? v : -v)]);
  return out;
}

function tuneEye(eye, amount, gazeX, gazeY) {
  const out = { ...eye };
  if (eye.rig === 'sculpted' && amount !== 1) {
    // Intensity blends a sculpted pose toward or past neutral. Shape, size and corner radius stay shared.
    const base = builtins.neutral.leftEye;
    for (const [key, [, low, high]] of Object.entries(numbers)) {
      if (typeof base[key] === 'number' && typeof eye[key] === 'number') out[key] = clamp(base[key] + (eye[key] - base[key]) * amount, low, high);
    }
    out.color = mixHex(base.color, eye.color, Math.min(1, amount));
    out.glowColor = mixHex(base.glowColor, eye.glowColor, Math.min(1, amount));
  }
  out.gazeX = clamp(out.gazeX + gazeX * GAZE_X, numbers.gazeX[1], numbers.gazeX[2]);
  out.gazeY = clamp(out.gazeY - gazeY * GAZE_Y, numbers.gazeY[1], numbers.gazeY[2]);
  return out;
}

// intensity 0–1.5 (0 = neutral, 1 = as designed), gaze_x/gaze_y −1…1 (positive = right/up), mirror swaps the sides.
export function tuneExpression(spec, options = {}) {
  const amount = finite(options.intensity, 1, 0, 1.5);
  const gazeX = finite(options.gaze_x, 0, -1, 1), gazeY = finite(options.gaze_y, 0, -1, 1), mirror = options.mirror === true;
  if (amount === 1 && !gazeX && !gazeY && !mirror) return spec;
  const tune = (pose) => {
    const [left, right] = mirror ? [flip(pose.rightEye), flip(pose.leftEye)] : [pose.leftEye, pose.rightEye];
    return normalizeExpression({ leftEye: tuneEye(left, amount, gazeX, gazeY), rightEye: tuneEye(right, amount, gazeX, gazeY) });
  };
  if (spec.keyframes) return { ...spec, keyframes: spec.keyframes.map((frame) => ({ ...frame, expression: tune(frame.expression) })) };
  return { ...spec, ...tune(spec) };
}

// Chains named expressions into one timed animation. lookup(name) returns a stored spec or throws.
export function sequenceAnimation(steps, lookup) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > MAX_SEQUENCE_STEPS) throw new Error(`Use 1–${MAX_SEQUENCE_STEPS} steps.`);
  let budget = MAX_ANIMATION_MS;
  const keyframes = [];
  for (const step of steps) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) throw new Error('Each step needs a name.');
    const name = expressionName(step.name), spec = lookup(name);
    const first = spec.keyframes?.[0];
    const pose = first ? first.expression : { leftEye: spec.leftEye, rightEye: spec.rightEye };
    const durationMs = Math.min(budget, Math.round(finite(step.duration_ms, 1200, 200, 5000)));
    if (durationMs < 200) break;
    budget -= durationMs;
    const tuned = tuneExpression(pose, step), mood = moodNames.includes(name) ? name : first?.mood;
    keyframes.push({ durationMs, expression: { leftEye: tuned.leftEye, rightEye: tuned.rightEye }, ...(mood ? { mood } : {}) });
  }
  return normalizeAnimation({ keyframes, durationMs: keyframes.reduce((sum, frame) => sum + frame.durationMs, 0) });
}

export function normalizeGesture(input) {
  const gesture = input?.gesture;
  if (!gestureNames.includes(gesture)) throw new Error(`Use one of these gestures: ${gestureNames.join(', ')}.`);
  const fixed = gesture === 'blink' || gesture === 'double_blink';
  return { gesture, x: finite(input.x, 0, -1, 1), y: finite(input.y, 0, -1, 1), strength: finite(input.strength, 1, .2, 1.5),
    durationMs: fixed ? gestureDefaults[gesture] : Math.round(finite(input.duration_ms, gestureDefaults[gesture], 200, 4000)),
    // Automatic speech reactions never interrupt a gesture the model asked for.
    source: input.source === 'auto' ? 'auto' : 'agent' };
}
