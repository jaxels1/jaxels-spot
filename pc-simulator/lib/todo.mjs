// To-do and shopping lists by voice, with no AI in between (settings `lists`: [{ name, items: [{ text, done }] }]).
//   "add milk, eggs and bread to the shopping list"   "put call the plumber on my to-do list"
//   "take eggs off the shopping list"   "cross off milk"   "what's on my shopping list"   "clear the camping list"
//   "what lists do I have"
// Any name works ("the camping list"); a list is made when something is first added to it. When Home Assistant is
// connected and has a to-do list of the same name (its Shopping List, or any todo entity), that list is used instead,
// so the Spot, the Home Assistant app and its other devices share it.
import { plainWords } from './routines.mjs';

export const MAX_LISTS = 12, MAX_ITEMS = 100, MAX_TEXT = 120;
const ALIASES = { shopping: ['shopping', 'grocery', 'groceries', 'shopping list'], 'to-do': ['to do', 'todo', 'to-do', 'task', 'tasks', 'things to do'] };

/** A list's name as kept: "shopping", "to-do", or the words said ("camping"). */
export function listName(said) {
  const words = plainWords(said).replace(/^(?:my|the|our|a) /, '').replace(/ list$/, '').trim();
  for (const [name, aliases] of Object.entries(ALIASES)) if (aliases.includes(words)) return name;
  return words.split(' ').slice(0, 3).join(' ');
}

// The things in "milk, eggs and bread": split at commas (and the "and" before the last), as speech-to-text writes a
// list. Without commas the words stay one thing ("mac and cheese").
export function itemsIn(text) {
  const raw = String(text).trim().replace(/[.!?]+$/, '');
  const parts = /,/.test(raw) ? raw.split(/\s*,\s*(?:and\s+)?|\s+and\s+(?=[^,]*$)/i) : [raw];
  return [...new Set(parts.map((part) => part.replace(/^(?:some|a|an|the)\s+/i, '').trim().slice(0, MAX_TEXT)).filter(Boolean))].slice(0, 20);
}

const LIST = String.raw`(?:my |the |our )?([a-z0-9' -]{1,40}?) list`;
const ADD = new RegExp(String.raw`^(?:please )?(?:add|put) (.+?) (?:to|on|onto|in) ${LIST}$`);
const REMOVE = new RegExp(String.raw`^(?:please )?(?:remove|delete|take|cross|check|tick|mark)(?: off)? (.+?)(?: as done)? (?:off|from|on|off of|in) ${LIST}$`);
const REMOVE_SHORT = /^(?:please )?(?:cross|check|tick) off (.+)$/;
const READ = new RegExp(String.raw`^(?:what(?:'s| is) (?:on|in)|read(?: me)?|show(?: me)?|open|tell me) ${LIST}$`);
const NEED = /^what do (?:i|we) need (?:to buy|from the (?:shop|store|supermarket))$/;
const CLEAR = new RegExp(String.raw`^(?:please )?(?:clear|empty|wipe|delete everything (?:on|from)) ${LIST}$`);
const LISTS = /^(?:what|which) lists do (?:i|we) have$|^(?:read|show|tell)(?: me)? (?:my|our|all) lists$/;

/** What was said about a list: { add | remove | read | clear: { list, items? } } or { lists: true }, else null. */
export function todoCommand(text) {
  const said = plainWords(text);
  if (/playlist|play list/.test(said)) return null;
  let found;
  if ((found = ADD.exec(said))) return { add: { list: listName(found[2]), items: itemsIn(spokenPart(text, found[1])) } };
  if ((found = REMOVE.exec(said))) return { remove: { list: listName(found[2]), items: itemsIn(spokenPart(text, found[1])) } };
  if ((found = REMOVE_SHORT.exec(said))) return { remove: { list: '', items: itemsIn(spokenPart(text, found[1])) } };
  if ((found = READ.exec(said))) return { read: { list: listName(found[1]) } };
  if (NEED.test(said)) return { read: { list: 'shopping' } };
  if ((found = CLEAR.exec(said))) return { clear: { list: listName(found[1]) } };
  if (LISTS.test(said)) return { lists: true };
  return null;
}
// The things as they were written (with their commas), found again in the original words.
function spokenPart(text, plainPart) {
  const words = plainPart.split(' ');
  const pattern = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(String.raw`[\s,.;:!?"“”]+`).replace(/'/g, "['’]"), 'i');
  return pattern.exec(String(text))?.[0] || plainPart;
}

const same = (a, b) => plainWords(a) === plainWords(b);
const joined = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const called = (list) => (list === 'to-do' ? 'to-do list' : `${list} list`);

/** The kept lists with a command done: { lists, reply, show? } (show: the list to put on the screen). */
export function applyTodo(lists, asked) {
  const kept = structuredClone(Array.isArray(lists) ? lists : []);
  const find = (name) => kept.find((list) => same(list.name, name));
  if (asked.lists) {
    const names = kept.filter((list) => list.items.length).map((list) => list.name);
    return { lists: kept, reply: names.length ? `You have ${names.length === 1 ? 'one list' : `${names.length} lists`}: ${joined(names)}.` : 'Your lists are empty.' };
  }
  if (asked.add) {
    const { list: name, items } = asked.add;
    if (!items.length) return { lists: kept, reply: `What should I add to your ${called(name)}?` };
    let list = find(name);
    if (!list) {
      if (kept.length >= MAX_LISTS) return { lists: kept, reply: `You have ${MAX_LISTS} lists already. Clear one first.` };
      kept.push(list = { name, items: [] });
    }
    const fresh = items.filter((item) => !list.items.some((had) => !had.done && same(had.text, item)));
    list.items = [...list.items.filter((had) => !fresh.some((item) => same(had.text, item))), ...fresh.map((text) => ({ text, done: false }))].slice(-MAX_ITEMS);
    const reply = fresh.length ? `[[nod]] Added ${joined(fresh)} to your ${called(name)}.` : `${joined(items)} ${items.length > 1 ? 'are' : 'is'} already on your ${called(name)}.`;
    return { lists: kept, reply, show: name };
  }
  if (asked.remove) {
    const { items } = asked.remove;
    const list = asked.remove.list ? find(asked.remove.list) : kept.find((l) => items.some((item) => l.items.some((had) => same(had.text, item))));
    const name = list?.name || asked.remove.list || 'shopping';
    const gone = list ? items.filter((item) => list.items.some((had) => same(had.text, item))) : [];
    if (list) list.items = list.items.filter((had) => !gone.some((item) => same(had.text, item)));
    if (!gone.length) return { lists: kept, reply: `${joined(items)} ${items.length > 1 ? "aren't" : "isn't"} on your ${called(name)}.` };
    return { lists: kept.filter((l) => l.items.length || l === list), reply: `[[nod]] Took ${joined(gone)} off your ${called(name)}.`, show: name };
  }
  if (asked.read) {
    const name = asked.read.list, list = find(name), open = list?.items.filter((item) => !item.done) || [];
    if (!open.length) return { lists: kept, reply: `Your ${called(name)} is empty.`, show: name };
    const said = open.slice(0, 12).map((item) => item.text);
    return { lists: kept, reply: `Your ${called(name)} has ${open.length === 1 ? 'one thing' : `${open.length} things`}: ${joined(said)}${open.length > said.length ? ', and more on the screen' : ''}.`, show: name };
  }
  if (asked.clear) {
    const name = asked.clear.list;
    return { lists: kept.filter((list) => !same(list.name, name)), reply: `[[nod]] Cleared your ${called(name)}.`, show: name };
  }
  return { lists: kept, reply: '' };
}

/** A tap on a thing on the screen: done, or not done again. */
export function tickTodo(lists, name, text) {
  const kept = structuredClone(Array.isArray(lists) ? lists : []);
  const item = kept.find((list) => same(list.name, name))?.items.find((had) => had.text === text);
  if (item) item.done = !item.done;
  return kept;
}

/** Valid lists from settings: names and things trimmed, at most MAX_LISTS of MAX_ITEMS. */
export function cleanLists(lists) {
  if (!Array.isArray(lists)) return [];
  return lists.filter((list) => list && typeof list.name === 'string' && Array.isArray(list.items)).slice(0, MAX_LISTS).map((list) => ({
    name: list.name.trim().slice(0, 40) || 'list',
    items: list.items.filter((item) => item && typeof item.text === 'string' && item.text.trim()).slice(-MAX_ITEMS)
      .map((item) => ({ text: item.text.trim().slice(0, MAX_TEXT), done: item.done === true })),
  }));
}

// Home Assistant's to-do lists (todo entities): the one named like the list, read and changed through its services.
export async function homeTodo(call, name) {
  const states = await call('api/states');
  const want = plainWords(name);
  const entity = (Array.isArray(states) ? states : []).find((s) => s.entity_id?.startsWith('todo.')
    && [plainWords(s.attributes?.friendly_name || ''), plainWords(s.entity_id.slice(5).replace(/_/g, ' '))].some((n) => n === want || n === `${want} list`));
  return entity?.entity_id || null;
}
export async function homeTodoItems(call, entity) {
  const answer = await call('api/services/todo/get_items?return_response', { method: 'POST', body: { entity_id: entity } });
  const items = answer?.service_response?.[entity]?.items || [];
  return items.slice(0, MAX_ITEMS).map((item) => ({ text: String(item.summary || '').slice(0, MAX_TEXT), done: item.status === 'completed' })).filter((item) => item.text);
}
/** Does a command on a Home Assistant list; the reply says what happened, as for a kept list. */
export async function homeTodoApply(call, entity, asked) {
  const before = await homeTodoItems(call, entity);
  const name = asked.add?.list || asked.remove?.list || asked.read?.list || asked.clear?.list;
  const done = applyTodo([{ name, items: before }], asked);
  const after = done.lists[0]?.items || [];
  const service = (what, body) => call(`api/services/todo/${what}`, { method: 'POST', body: { entity_id: entity, ...body } });
  for (const item of after) if (!before.some((had) => had.text === item.text)) await service('add_item', { item: item.text });
  const removed = before.filter((had) => !after.some((item) => item.text === had.text));
  if (removed.length) await service('remove_item', { item: removed.map((item) => item.text) });
  return { reply: done.reply, show: done.show, items: after };
}
