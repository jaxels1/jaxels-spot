export const shapes = ['rounded_rect', 'superellipse', 'circle', 'crescent', 'arc', 'heart', 'star', 'spiral', 'cross_x', 'line', 'dot', 'bezier_path'];
export const animations = ['none', 'pulse', 'bounce', 'jitter', 'sway', 'spin', 'scan', 'wink'];
export const fills = ['solid', 'outline', 'scanline_oled'];
// Built-in names double as moods: a keyframe may borrow a built-in's micro-motion.
export const moodNames = ['neutral', 'happy', 'excited', 'listening', 'thinking', 'speaking', 'curious', 'skeptical', 'confused', 'annoyed', 'angry', 'sad', 'shocked', 'sleepy', 'sleeping', 'love'];
export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export const numbers = {
  width: [79, 4, 112], height: [110, 4, 134], cornerRadius: [16, 0, 60], rotationDeg: [0, -180, 180],
  offsetX: [0, -66, 66], offsetY: [0, -105, 105], gazeX: [0, -49, 49], gazeY: [0, -49, 49],
  topLidCut: [0, 0, 1], bottomLidCut: [0, 0, 1], topLidAngleDeg: [0, -45, 45], bottomLidAngleDeg: [0, -45, 45],
  scaleX: [1, .50, 1.45], scaleY: [1, .08, 1.45],
  topLidDepth: [0, 0, 1], bottomLidDepth: [0, 0, 1],
  topLidCurve: [0, -.26, .26], bottomLidCurve: [0, -.26, .26],
  pupilScale: [0, 0, .85], innerCutout: [0, 0, .85], glowRadius: [13, 0, 25], speed: [1, .12, 5],
  intensity: [.45, 0, 1], blinkRate: [1, 0, 4], springStiffness: [190, 50, 430], springDamping: [24, 8, 60],
};

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const allowed = (value, choices, fallback, label) => {
  if (value === undefined) return fallback;
  if (!choices.includes(value)) throw new Error(`Unsupported ${label}: ${String(value).slice(0, 40)}`);
  return value;
};
const color = (value, fallback) => {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Colors use #RRGGBB.');
  return value;
};
const coordinates = { M: 2, L: 2, Q: 4, C: 6, Z: 0 };

function normalizeEye(input) {
  if (!plain(input)) throw new Error('Supply a leftEye and a rightEye object.');
  const eye = Object.fromEntries(Object.entries(numbers).map(([key, [fallback, min, max]]) => [key,
    clamp(typeof input[key] === 'number' && Number.isFinite(input[key]) ? input[key] : fallback, min, max)]));
  eye.shape = allowed(input.shape, shapes, 'superellipse', 'shape');
  eye.fillMode = allowed(input.fillMode, fills, 'solid', 'fill mode');
  if (input.rig === 'sculpted' && eye.shape === 'rounded_rect' && eye.fillMode === 'solid') {
    eye.rig = 'sculpted';
    eye.topLidAngleDeg = clamp(eye.topLidAngleDeg, -35, 35);
    eye.bottomLidAngleDeg = clamp(eye.bottomLidAngleDeg, -35, 35);
    if (input.topLidDepth === undefined) eye.topLidDepth = eye.topLidCut;
    if (input.bottomLidDepth === undefined) eye.bottomLidDepth = eye.bottomLidCut;
  }
  eye.animation = allowed(input.animation, animations, 'none', 'animation');
  eye.color = color(input.color, '#53dcff');
  eye.glowColor = color(input.glowColor, '#28baf7');
  if (eye.shape === 'bezier_path') {
    const path = input.path;
    if (!Array.isArray(path) || path.length < 2 || path.length > 32 || path[0]?.[0] !== 'M') {
      throw new Error('A custom path needs 2–32 commands and starts with M.');
    }
    eye.path = path.map((command) => {
      if (!Array.isArray(command) || !Object.hasOwn(coordinates, command[0]) || command.length !== coordinates[command[0]] + 1 ||
          command.slice(1).some((entry) => typeof entry !== 'number' || !Number.isFinite(entry))) throw new Error('Invalid custom path command.');
      return [command[0], ...command.slice(1).map((value) => clamp(value, -1, 1))];
    });
  }
  return eye;
}

function pose(value) {
  if (!plain(value)) throw new Error('An expression must be an object.');
  return { leftEye: normalizeEye(value.leftEye), rightEye: normalizeEye(value.rightEye) };
}

export function normalizeExpression(value) {
  if (!plain(value)) throw new Error('An expression must be an object.');
  if (value.keyframes === undefined) return pose(value);
  if (!Array.isArray(value.keyframes) || value.keyframes.length < 1 || value.keyframes.length > 16) {
    throw new Error('Use 1–16 keyframes.');
  }
  return { loop: value.loop === true, keyframes: value.keyframes.map((frame) => {
    if (!plain(frame) || typeof frame.durationMs !== 'number' || !Number.isFinite(frame.durationMs)) throw new Error('A keyframe needs a durationMs.');
    const mood = moodNames.includes(frame.mood) ? { mood: frame.mood } : {};
    return { durationMs: clamp(Math.round(frame.durationMs), 80, 5000), expression: pose(frame.expression), ...mood };
  }) };
}

export function expressionName(value) {
  const name = String(value ?? '').trim().toLowerCase().replace(/\s+/g, '_');
  if (!/^[a-z][a-z0-9_-]{0,47}$/.test(name)) throw new Error('Use 1–48 lowercase letters, digits, dashes, or underscores. Start with a letter.');
  return name;
}

const eye = (options = {}) => ({ shape: 'superellipse', ...options });
const pair = (left = {}, right = left) => ({ leftEye: eye(left), rightEye: eye(right) });
// These moods deform the same body. Width, height, base spacing, and the corner radius stay fixed.
const sculpt = (left = {}, right = left) => pair(
  { shape:'rounded_rect', rig:'sculpted', cornerRadius:18, glowColor:'#53dcff', springStiffness:352, springDamping:32, ...left },
  { shape:'rounded_rect', rig:'sculpted', cornerRadius:18, glowColor:'#53dcff', springStiffness:352, springDamping:32, ...right });
const joy={bottomLidDepth:.42,bottomLidCurve:.155,offsetY:-8};
const excited={...joy,scaleX:1.11,scaleY:1.18,bottomLidDepth:.41,bottomLidCurve:.21,offsetY:-13,color:'#88f9ef',glowColor:'#55eddf',springDamping:26};
const focus={gazeX:26,gazeY:-22,bottomLidDepth:.18,bottomLidCurve:.025};
const angry={topLidDepth:.34,bottomLidDepth:.15,scaleY:.92,color:'#ff8069',glowColor:'#fb584d'};
const sad={topLidDepth:.33,topLidCurve:.035,offsetY:14,scaleX:.91,blinkRate:.68,color:'#619bdc',glowColor:'#4690ca'};
const sleepy={topLidDepth:.68,topLidCurve:.025,offsetY:12,blinkRate:.55,color:'#6399c6',glowColor:'#466d93',glowRadius:10};
const love={...joy,bottomLidDepth:.49,bottomLidCurve:.13,offsetY:-4,scaleX:1.035,color:'#ff90bf',glowColor:'#ed68a4'};
export const builtins = Object.freeze(Object.fromEntries(Object.entries({
  neutral: sculpt(),
  happy: sculpt({...joy,rotationDeg:-2},{...joy,rotationDeg:2,offsetY:-6}),
  excited: sculpt({...excited,rotationDeg:-4},{...excited,rotationDeg:4}),
  listening: sculpt({scaleX:1.05,scaleY:1.12,rotationDeg:-4,offsetY:-6,color:'#6ce9ff'},{scaleX:1.05,scaleY:1.12,rotationDeg:4,offsetY:-5,color:'#6ce9ff'}),
  thinking: sculpt({...focus,scaleX:.91,scaleY:.99},{...focus,scaleX:1,scaleY:1.04,offsetY:-4}),
  speaking: sculpt({scaleX:1.025,scaleY:.98,bottomLidDepth:.035,color:'#69e8fb'},{scaleX:1.025,scaleY:1.015,bottomLidDepth:.028,color:'#69e8fb'}),
  curious: sculpt({scaleX:1.12,scaleY:1.18,offsetY:-8,rotationDeg:-6,gazeX:12},{scaleX:.88,scaleY:.84,offsetY:6,rotationDeg:6,gazeX:12}),
  skeptical: sculpt({scaleY:1.12,offsetY:-8,rotationDeg:-5,gazeX:-10},{topLidDepth:.52,gazeX:-10,offsetY:-2}),
  confused: sculpt({scaleX:1.06,scaleY:1.10,topLidDepth:.34,topLidAngleDeg:-19,rotationDeg:5,gazeX:-6,offsetY:-4},
    {scaleX:.92,scaleY:.83,topLidDepth:.22,topLidAngleDeg:13,rotationDeg:-5,gazeX:-6,offsetY:9}),
  annoyed: sculpt({topLidDepth:.52,gazeX:-15,offsetY:6,blinkRate:.58},{topLidDepth:.52,gazeX:-15,offsetY:6,blinkRate:.58}),
  angry: sculpt({...angry,topLidAngleDeg:24,offsetX:7},{...angry,topLidAngleDeg:-24,offsetX:-7}),
  sad: sculpt({...sad,topLidAngleDeg:-22},{...sad,topLidAngleDeg:22}),
  shocked: sculpt({scaleX:1.22,scaleY:1.28,offsetY:-9,color:'#a3f2ff',glowColor:'#67e8ff',springStiffness:417,springDamping:25}),
  sleepy: sculpt({...sleepy,topLidAngleDeg:-6},{...sleepy,topLidAngleDeg:6}),
  sleeping: sculpt({scaleY:.093,offsetY:24,color:'#467499',glowColor:'#3c668b',glowRadius:8,blinkRate:0,springStiffness:235,springDamping:30}),
  love: sculpt({...love,rotationDeg:-4},{...love,rotationDeg:4,offsetY:-2}),
}).map(([name, value]) => [name, normalizeExpression(value)])));

export const moonEye = normalizeExpression(pair({ shape: 'crescent', width: 85, height: 96, rotationDeg: -18,
  color: '#d2b7ff', glowColor: '#8863f4', animation: 'sway' }, { shape: 'star', width: 75, height: 79,
  rotationDeg: 10, color: '#76fff2', glowColor: '#32c8b3', animation: 'pulse' }));

export const eyeToolDescription = `Supply an object with leftEye and rightEye. Each eye may have shape (${shapes.join(', ')}), color/glowColor (#RRGGBB), fillMode (${fills.join(', ')}), animation (${animations.join(', ')}), and numeric fields ${Object.keys(numbers).join(', ')}. Set shape=rounded_rect and rig=sculpted for the unified solid face. Lid curves are signed numeric values; positive top curves droop and positive bottom curves lift at the center. For a bezier_path add path as command arrays M/L/Q/C/Z with coordinates in [-1,1]. For animated sequences supply keyframes [{durationMs, expression:{leftEye,rightEye}, mood}] and optional loop. A keyframe mood (${moodNames.join(', ')}) borrows that built-in's micro-motion for sculpted eyes. Sculpted eyes also honor animation, speed and intensity at gentler amplitudes.`;
