// A recipe or a how-to, one step at a time (the model's show_steps tool): the screen shows the step, jaxels says it,
// and "next", "go back", "repeat", "start over" and "I'm done" move through them at once, without the model.
import { plain } from './quick.mjs';

const NEXT = /^(?:next|next step|next one|(?:ok(?:ay)?|alright|done|got it|and)(?:,? next)?|what(?:'s| is) next|then what|continue|go on|keep going|move on)(?: please)?$/;
const BACK = /^(?:back|go back|previous|previous step|last step|the step before|one step back)(?: please)?$/;
const REPEAT = /^(?:repeat|repeat that|again|say that again|say it again|what was that|come again|what(?:'s| is) this step|what step am i on|which step)(?: please)?$/;
const FIRST = /^(?:start over|from the start|from the beginning|first step|restart the recipe)(?: please)?$/;
const END = /^(?:(?:i'm |im |i am |we're |were )?(?:done|finished)(?: cooking)?|stop the (?:recipe|steps)|close the (?:recipe|steps)|that's it|thats it|exit|end)$/;

/** The steps the model gave: { title, steps }, cleaned, or null when there are fewer than two. */
export function stepsFrom(input) {
  const steps = (Array.isArray(input?.steps) ? input.steps : []).map((step) => String(step || '').replace(/^\s*(?:step\s*)?\d+[.):]\s*/i, '').trim().slice(0, 240)).filter(Boolean).slice(0, 20);
  return steps.length >= 2 ? { title: String(input?.title || '').trim().slice(0, 40), steps } : null;
}

/** What is said for a step. */
export function stepLine(steps, index) {
  const last = index === steps.length - 1, step = /[.!?]$/.test(steps[index]) ? steps[index] : `${steps[index]}.`;
  return `Step ${index + 1}${last ? ', the last one' : ''}: ${step}${index === 0 ? ' Say next when you are ready.' : ''}`;
}

/** A request about the steps being shown, or null: { index, reply } with the step to show, or { done, reply }. */
export function stepsCommand(text, current) {
  if (!current) return null;
  const said = plain(text), { steps, index } = current;
  if (NEXT.test(said)) return index + 1 < steps.length ? { index: index + 1, reply: stepLine(steps, index + 1) } : { index, reply: "That was the last step. Say I'm done to close it." };
  if (BACK.test(said)) return { index: Math.max(0, index - 1), reply: stepLine(steps, Math.max(0, index - 1)) };
  if (REPEAT.test(said)) return { index, reply: stepLine(steps, index) };
  if (FIRST.test(said)) return { index: 0, reply: stepLine(steps, 0) };
  if (END.test(said)) return { done: true, reply: '[[happy]] Done. Enjoy!' };
  return null;
}
