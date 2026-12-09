// Sound packs (settings soundPack): sets of jaxels' short built-in sounds, made here as they play (no sound files).
// Each sound is notes: [frequency (Hz), start (s), length (s), wave, level]. The wave 'bell' is three sine partials
// (1, 2.76 and 5.4 times the note) dying away at their own speeds, as a struck bell or a marimba bar does.
//   wake    when it hears its wake word          volume  at the new level, as a button is pressed
//   done    when it stops listening              mute / unmute   the microphone button
//   button  a tap on a button on the round screen
// The jaxels pack is the sounds jaxels always had (its wake chime and volume boop live in audio.mjs), with nothing on
// "done". Your own sounds (Settings) still play instead of any pack's.
export const SOUND_PACKS = {
  jaxels: { name: 'jaxels', mute: [[523, 0, .1, 'sine', .16]], unmute: [[784, 0, .1, 'sine', .16]] },
  soft: { name: 'Soft', button: [[880, 0, .05, 'triangle', .14]], wake: [[523, 0, .22, 'triangle', .3], [784, .11, .26, 'triangle', .3]], volume: [[659, 0, .16, 'triangle', .28]],
    done: [[784, 0, .18, 'triangle', .22], [523, .1, .24, 'triangle', .22]], mute: [[440, 0, .14, 'triangle', .24]], unmute: [[660, 0, .14, 'triangle', .24]] },
  bells: { name: 'Bells', button: [[2093, 0, .18, 'bell', .08]], wake: [[1047, 0, .7, 'bell', .2], [1568, .12, .8, 'bell', .2]], volume: [[1319, 0, .45, 'bell', .18]],
    done: [[1568, 0, .6, 'bell', .16], [1047, .12, .7, 'bell', .16]], mute: [[880, 0, .4, 'bell', .16]], unmute: [[1319, 0, .4, 'bell', .16]] },
  marimba: { name: 'Marimba', button: [[1175, 0, .12, 'bell', .16]], wake: [[587, 0, .35, 'bell', .32], [880, .1, .4, 'bell', .32]], volume: [[698, 0, .3, 'bell', .3]],
    done: [[880, 0, .3, 'bell', .26], [587, .1, .35, 'bell', .26]], mute: [[440, 0, .3, 'bell', .26]], unmute: [[659, 0, .3, 'bell', .26]] },
  retro: { name: 'Retro (8-bit)', button: [[1319, 0, .025, 'square', .05]], wake: [[523, 0, .06, 'square', .08], [659, .06, .06, 'square', .08], [784, .12, .1, 'square', .08]], volume: [[988, 0, .05, 'square', .07]],
    done: [[784, 0, .06, 'square', .07], [523, .07, .1, 'square', .07]], mute: [[392, 0, .07, 'square', .07]], unmute: [[784, 0, .07, 'square', .07]] },
  glass: { name: 'Glass', button: [[3136, 0, .06, 'sine', .07]], wake: [[1760, 0, .3, 'sine', .14], [2637, .07, .35, 'sine', .12]], volume: [[2093, 0, .14, 'sine', .13]],
    done: [[2637, 0, .2, 'sine', .11], [1760, .08, .3, 'sine', .11]], mute: [[1397, 0, .14, 'sine', .12]], unmute: [[2093, 0, .14, 'sine', .12]] },
  quiet: { name: 'Quiet (no sounds)', button: [], wake: [], volume: [], done: [], mute: [], unmute: [] },
};
