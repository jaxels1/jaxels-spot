// Arithmetic for jaxels: the model's calculate tool and quick sums said aloud ("what's 15 times 23"). Small home models
// get sums wrong, so they are worked out here, exactly. A small parser of its own: nothing is ever run as code.
//   numbers (1,234.5), + - * / ^ (or ** × ÷ x), parentheses, % after a number (15% = 0.15), "of" after a percent
//   (15% of 80), sqrt cbrt sin cos tan (degrees) asin acos atan log (base 10) ln abs round floor ceil, pi, e

const FUNCTIONS = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  log: Math.log10, ln: Math.log, exp: Math.exp,
  sin: (x) => Math.sin(x * Math.PI / 180), cos: (x) => Math.cos(x * Math.PI / 180), tan: (x) => Math.tan(x * Math.PI / 180),
  asin: (x) => Math.asin(x) * 180 / Math.PI, acos: (x) => Math.acos(x) * 180 / Math.PI, atan: (x) => Math.atan(x) * 180 / Math.PI,
};
const CONSTANTS = { pi: Math.PI, e: Math.E };

function tokens(text) {
  const source = String(text).toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/\*\*/g, '^').replace(/×/g, '*').replace(/([\d)]\s*)x(?=\s*[\d(.])/g, '$1*')
    .replace(/÷/g, '/').replace(/−/g, '-');
  const list = [];
  for (let i = 0; i < source.length;) {
    const rest = source.slice(i);
    const match = /^\s+/.exec(rest) || /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/.exec(rest) || /^[a-z]+/.exec(rest) || /^[-+*/^()%]/.exec(rest);
    if (!match) throw new Error(`I can't read "${rest[0]}"`);
    if (!/^\s/.test(match[0])) list.push(match[0]);
    i += match[0].length;
  }
  return list;
}

/** The value of an arithmetic expression, or an Error thrown for anything else. */
export function evaluate(expression) {
  const list = tokens(expression);
  if (!list.length || list.length > 200) throw new Error('That is not a sum I can work out.');
  let at = 0;
  const peek = () => list[at], take = () => list[at++];
  const expect = (token) => { if (take() !== token) throw new Error(`Expected "${token}"`); };
  // sum: product (+|- product)*; product: unary ((*|/) unary | implied *)*; unary: (+|-) unary | power
  // power: postfix (^ unary)?, so -2^2 is -4; postfix: atom (% (of unary)?)*; atom: number | constant | function unary | ( sum )
  function sum() {
    let value = product();
    while (peek() === '+' || peek() === '-') value = take() === '+' ? value + product() : value - product();
    return value;
  }
  function product() {
    let value = unary();
    for (;;) {
      if (peek() === '*' || peek() === '/') {
        const op = take(), right = unary();
        value = op === '*' ? value * right : value / right;
      } else if (peek() === '(' || (peek() && /^[a-z]/.test(peek()) && peek() !== 'of')) value *= unary(); // 2pi, 3(4)
      else return value;
    }
  }
  function unary() {
    if (peek() === '-') { take(); return -unary(); }
    if (peek() === '+') { take(); return unary(); }
    return power();
  }
  function power() {
    const base = postfix();
    if (peek() !== '^') return base;
    take();
    return base ** unary();
  }
  function postfix() {
    let value = atom();
    while (peek() === '%') {
      take(); value /= 100;
      if (peek() === 'of') { take(); value *= unary(); }
    }
    return value;
  }
  function atom() {
    const token = take();
    if (token === undefined) throw new Error('The sum ends too soon.');
    if (token === '(') { const value = sum(); expect(')'); return value; }
    if (/^[\d.]/.test(token)) return Number(token);
    if (Object.hasOwn(CONSTANTS, token)) return CONSTANTS[token];
    if (Object.hasOwn(FUNCTIONS, token)) return FUNCTIONS[token](unary());
    throw new Error(`I don't know "${token}" in a sum.`);
  }
  const value = sum();
  if (at < list.length) throw new Error(`I can't read "${list[at]}" there.`);
  if (!Number.isFinite(value)) throw new Error(Number.isNaN(value) ? 'That has no answer.' : 'That is too big, or a division by zero.');
  return value;
}

/** A result as it is said: up to 10 significant digits, no float noise (0.1 + 0.2 → 0.3), no trailing zeros. */
export function format(value) {
  if (Object.is(value, -0) || Math.abs(value) < 1e-12) return '0';
  const rounded = Number(value.toPrecision(10));
  if (Math.abs(rounded) >= 1e15 || Math.abs(rounded) < 1e-6) return rounded.toExponential().replace(/\.?0+e/, 'e');
  return String(rounded);
}

/** A result as it is said: at most 2 decimals from 1 up ("5.63", money and most sums), 3 significant digits below. */
export function spoken(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  if (Math.abs(number) >= 1e15 || (number !== 0 && Math.abs(number) < 1e-6)) return format(number);
  return format(Math.abs(number) >= 1 ? Math.round(number * 100) / 100 : Number(number.toPrecision(3)));
}

/** A sum as it is said: "84.5*0.2/3" → "84.5 times 0.2 divided by 3". */
export function spokenExpression(expression) {
  return String(expression).toLowerCase().replace(/\*\*/g, '^').replace(/\bsqrt\s*/g, ' the square root of ').replace(/\bcbrt\s*/g, ' the cube root of ')
    .replace(/\(/g, ' ').replace(/\)\s*(?=[-+*/^×÷])/g, ', ').replace(/\)/g, ' ').replace(/\*|×/g, ' times ').replace(/\/|÷/g, ' divided by ')
    .replace(/\+/g, ' plus ').replace(/(\S)\s*-\s*/g, '$1 minus ').replace(/\^/g, ' to the power of ').replace(/%/g, ' percent ')
    .replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();
}

/** The calculate tool: { expression, result } or { error }. */
export function calculate(expression) {
  try {
    const text = String(expression ?? '').slice(0, 300);
    return { expression: text, result: format(evaluate(text)) };
  } catch (error) { return { error: error.message }; }
}

// ---- sums said aloud ("what's 15 times 23", "square root of 81", "20 percent of 45") -----------------------------
const NUMBER_WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
const SPOKEN = [
  [/\bsquare root of\b/g, ' sqrt '], [/\bcube root of\b/g, ' cbrt '],
  [/\bto the power of\b|\braised to(?: the power of)?\b|\bto the\b/g, ' ^ '], [/\bsquared\b/g, ' ^ 2 '], [/\bcubed\b/g, ' ^ 3 '],
  [/\bthe\b/g, ' '],
  [/\bplus\b|\band\b/g, ' + '], [/\bminus\b|\btake away\b/g, ' - '],
  [/\btimes\b|\bmultiplied by\b/g, ' * '], [/\bdivided by\b|\bover\b/g, ' / '],
  [/\bpercent of\b/g, ' % of '], [/\bpercent\b/g, ' % '], [/(\d)\s*x\s*(?=\d)/g, '$1 * '], [/\bpoint\b/g, ' . '],
];
const ASK = /^(?:what(?:'s| is| does)|whats|calculate|compute|work out|how much is|tell me|solve)\s+(.+?)(?:\s+(?:equal|equals|make|come to))?$/;

/** A sum said aloud and its answer, { reply }, or null when it is not plainly a sum. said is lower case, no punctuation
 * but the decimal point (quick.mjs plain). */
export function spokenSum(said) {
  const ask = ASK.exec(said);
  const asked = ask ? ask[1] : said;
  let math = ` ${asked} `;
  for (const [pattern, replacement] of SPOKEN) math = math.replace(pattern, replacement);
  // Number words ("twenty five") become digits; anything else left over that is not part of a sum means no.
  math = math.replace(/\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\s+(?:one|two|three|four|five|six|seven|eight|nine)\b/g,
    (pair) => String(pair.split(/\s+/).reduce((sum, word) => sum + NUMBER_WORDS[word], 0)));
  math = math.replace(/\b[a-z]+\b/g, (word) => (Object.hasOwn(NUMBER_WORDS, word) ? String(NUMBER_WORDS[word]) : word));
  math = math.replace(/(\d)\s+\.\s+(\d)/g, '$1.$2').replace(/\s+/g, ' ').trim();
  if (!/\d/.test(math) || !/[-+*/^%]|sqrt|cbrt/.test(math) || /[a-z]/.test(math.replace(/\b(?:sqrt|cbrt|of|pi)\b/g, ''))) return null;
  // Only an ask ("what's ...") or a bare sum ("15 times 23"), never a sentence that happens to hold numbers.
  if (!ask && !/^[-\d(]|^(?:sqrt|cbrt)/.test(math)) return null;
  const { result, error } = calculate(math);
  if (error) return null;
  return { reply: `${asked.replace(/\s+/g, ' ').trim()} is ${spoken(result)}.`.replace(/^./, (c) => c.toUpperCase()), sum: math, result };
}
