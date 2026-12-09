// The morning briefing: after you stop an alarm (the Stop button, a tap, or the wake word and "stop" / "I'm up"), and
// whenever you say "good morning", jaxels says the time and date, the weather, what's on your calendar today and your
// next alarm, with no AI in between, and shows the weather. Parts it cannot get (no town set, no Home Assistant) are
// left out. Settings: morning.briefing (on unless turned off).
import { calendarLine, weatherLine } from './glance.mjs';

const STOPPED = /^(?:(?:ok(?:ay)?|alright|yeah|yes) )?(?:stop(?: it| that| the alarm| alarm)?|(?:turn|switch) (?:it |that |the alarm )?off(?: the alarm)?|alarm off|dismiss(?: the alarm| alarm)?|(?:i'?m|i am) (?:up|awake)|i'?m getting up|enough)(?: now| please| thanks| thank you)*$/;

/** True for what people say to end a ringing alarm (said: plain lowercase words). */
export function alarmDone(said) { return STOPPED.test(String(said).trim()); }

const clock = (date) => date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/** How the next alarm is said: "at 6:30 AM tomorrow", "on Friday at 7:00 AM". */
export function nextAlarmWords(due, now = new Date()) {
  const at = new Date(due), today = new Date(now); today.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - today.getTime()) / 864e5);
  if (days <= 0) return `at ${clock(at)} today`;
  if (days === 1) return `at ${clock(at)} tomorrow`;
  if (days < 7) return `on ${at.toLocaleDateString('en-US', { weekday: 'long' })} at ${clock(at)}`;
  return `on ${at.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} at ${clock(at)}`;
}

/**
 * The briefing's words. weather() and calendar() fetch (lib/glance.mjs glanceWeather / glanceCalendar); either may
 * fail and is then left out. nextAlarm: when the next alarm rings (ms) or null.
 */
export async function morningBriefing({ now = new Date(), weather, calendar, nextAlarm = null, greet = true }) {
  const hour = now.getHours();
  const parts = [greet ? (hour < 12 ? '[[happy]] Good morning!' : hour < 18 ? '[[happy]] Good afternoon!' : '[[happy]] Good evening!') : '',
    `It's ${clock(now)} on ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}.`];
  const [w, c] = await Promise.allSettled([weather ? weather() : Promise.reject(new Error('none')), calendar ? calendar() : Promise.reject(new Error('none'))]);
  let shownWeather = false;
  if (w.status === 'fulfilled') { parts.push(weatherLine(w.value)); shownWeather = true; }
  if (c.status === 'fulfilled' && c.value?.calendars) parts.push(calendarLine(c.value, now));
  if (nextAlarm) parts.push(`Your next alarm is ${nextAlarmWords(nextAlarm, now)}.`);
  return { text: parts.filter(Boolean).join(' '), weather: shownWeather };
}
