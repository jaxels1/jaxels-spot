// The Spot's look (settings `look`): a colour theme for the eyes and a font for the clock and the screens.
// A theme moves the blues of jaxels' own eyes to its hue (the shell's tint); the colours of feelings (red when cross,
// pink when fond) stay. The fonts are the ones Android already has on the Spot (/system/etc/fonts.xml), so nothing is
// downloaded; on a PC the nearest font stands in.

/** hue: degrees; sat: saturation multiplier; light: added lightness. ice is jaxels' own cyan (no change). */
export const THEMES = {
  ice: { name: 'Ice (jaxels blue)', tint: null },
  ocean: { name: 'Ocean', tint: { hue: 218, sat: 1, light: -.02 } },
  teal: { name: 'Teal', tint: { hue: 176, sat: 1, light: -.04 } },
  mint: { name: 'Mint', tint: { hue: 152, sat: .9, light: 0 } },
  lime: { name: 'Lime', tint: { hue: 88, sat: 1, light: -.04 } },
  gold: { name: 'Gold', tint: { hue: 47, sat: 1, light: -.03 } },
  amber: { name: 'Amber', tint: { hue: 33, sat: 1, light: -.03 } },
  coral: { name: 'Coral', tint: { hue: 10, sat: .95, light: 0 } },
  rose: { name: 'Rose', tint: { hue: 335, sat: .95, light: .02 } },
  violet: { name: 'Violet', tint: { hue: 272, sat: 1, light: 0 } },
  lavender: { name: 'Lavender', tint: { hue: 255, sat: .55, light: .08 } },
  white: { name: 'White', tint: { hue: 0, sat: 0, light: .14 } },
  night: { name: 'Night red', tint: { hue: 2, sat: 1, light: -.12 } },
  graphite: { name: 'Graphite', tint: { hue: 205, sat: .12, light: -.06 } },
};

/** CSS font families Android has (with a PC stand-in after each). */
export const FONTS = {
  'sans-serif': { name: 'Roboto', css: 'sans-serif' },
  'sans-serif-light': { name: 'Roboto Light', css: '"sans-serif-light", "Segoe UI Light", sans-serif' },
  'sans-serif-thin': { name: 'Roboto Thin', css: '"sans-serif-thin", "Segoe UI Semilight", sans-serif' },
  'sans-serif-condensed': { name: 'Roboto Condensed', css: '"sans-serif-condensed", "Arial Narrow", sans-serif' },
  lato: { name: 'Lato', css: 'jaxels-lato, sans-serif' },
  rubik: { name: 'Rubik', css: 'jaxels-rubik, sans-serif' },
  'source-sans-pro': { name: 'Source Sans', css: '"source-sans-pro", "Source Sans Pro", sans-serif' },
  serif: { name: 'Noto Serif', css: 'serif' },
  monospace: { name: 'Mono', css: 'monospace' },
  'serif-monospace': { name: 'Typewriter', css: '"serif-monospace", "Courier New", monospace' },
  casual: { name: 'Casual', css: 'casual, "Comic Sans MS", cursive' },
  cursive: { name: 'Handwriting', css: 'cursive' },
  'sans-serif-smallcaps': { name: 'Small capitals', css: '"sans-serif-smallcaps", sans-serif' },
};

const SAID = { back: 'ice', blue: 'ocean', cyan: 'ice', default: 'ice', normal: 'ice', usual: 'ice', green: 'mint', yellow: 'gold', orange: 'amber', red: 'night',
  pink: 'rose', purple: 'violet', grey: 'graphite', gray: 'graphite', silver: 'graphite' };
/** "Make your eyes pink", "change your theme to violet", "change your eyes back": { theme } or null. */
export function lookCommand(said) {
  const found = /^(?:make|turn|change|set|switch) (?:your |the )?(?:eyes?|theme|eye colou?r|colou?r)(?: colou?r)? (?:to |back to |into )?(?:the )?([a-z ]+?)(?: theme| colou?r)?(?: please)?$|^(?:change|switch|turn) (?:your )?eyes back(?: to normal)?$/.exec(said);
  if (!found) return null;
  const word = (found[1] || 'default').trim();
  const theme = Object.hasOwn(THEMES, word) ? word : SAID[word] || Object.keys(THEMES).find((key) => THEMES[key].name.toLowerCase() === word);
  return theme ? { theme } : null;
}
