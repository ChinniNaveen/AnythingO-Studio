// Scheduled workflow runs. A schedule keeps a copy of the workflow and when to run it:
// once { at: 'YYYY-MM-DDTHH:MM' }, daily { time: 'HH:MM' }, weekly { time, days: [0-6, Sunday = 0] }
// or interval { minutes }. Times are local to this PC.
export const SCHEDULE_KINDS = ['once', 'daily', 'weekly', 'interval'];
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** A run that is this late (the app was closed) is reported as missed instead of started. */
export const MISSED_AFTER_MS = 15 * 60 * 1000;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function atTime(day, time) {
  const [, hours, minutes] = TIME.exec(time);
  const date = new Date(day);
  date.setHours(Number(hours), Number(minutes), 0, 0);
  return date;
}

/** Throws a readable error when a schedule cannot run. */
export function validateSchedule(schedule) {
  if (!String(schedule.name ?? '').trim()) throw new Error('Give the schedule a name.');
  if (!SCHEDULE_KINDS.includes(schedule.kind)) throw new Error('Choose how often the workflow runs.');
  if (schedule.kind === 'once' && Number.isNaN(new Date(schedule.at).getTime())) throw new Error('Choose a date and time.');
  if ((schedule.kind === 'daily' || schedule.kind === 'weekly') && !TIME.test(schedule.time ?? '')) throw new Error('Choose a time.');
  if (schedule.kind === 'weekly' && !schedule.days?.length) throw new Error('Choose at least one day.');
  if (schedule.kind === 'interval' && !(Number.isInteger(Number(schedule.minutes)) && Number(schedule.minutes) >= 5)) {
    throw new Error('Repeat every 5 minutes or more.');
  }
}

/** The first run time strictly after `after`, or null when a one-time schedule has passed. */
export function nextRun(schedule, after = new Date()) {
  if (schedule.kind === 'once') {
    const at = new Date(schedule.at);
    return at > after ? at : null;
  }
  if (schedule.kind === 'interval') return new Date(after.getTime() + Number(schedule.minutes) * 60000);
  for (let offset = 0; offset <= 7; offset++) {
    const day = new Date(after);
    day.setDate(day.getDate() + offset);
    const candidate = atTime(day, schedule.time);
    if (candidate > after && (schedule.kind === 'daily' || schedule.days.includes(candidate.getDay()))) return candidate;
  }
  return null;
}

/** Plain-language description, e.g. "Every Mon, Wed at 09:00". */
export function describeSchedule(schedule) {
  if (schedule.kind === 'once') return `Once on ${new Date(schedule.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
  if (schedule.kind === 'daily') return `Every day at ${schedule.time}`;
  if (schedule.kind === 'weekly') return `Every ${[...schedule.days].sort().map((d) => DAY_NAMES[d]).join(', ')} at ${schedule.time}`;
  return `Every ${schedule.minutes} minutes`;
}

/** Creates a schedule with its first run time. */
export function createSchedule(fields, workflow, now = new Date(), id = crypto.randomUUID()) {
  const schedule = { id, enabled: true, lastRun: null, ...fields, workflow };
  if (schedule.kind === 'interval') schedule.minutes = Number(schedule.minutes);
  validateSchedule(schedule);
  const next = nextRun(schedule, now);
  if (!next) throw new Error('That time has already passed.');
  return { ...schedule, nextRunAt: next.toISOString() };
}

/** Splits enabled schedules whose time has come into those to run now and those missed while the app was closed. */
export function dueSchedules(schedules, now = new Date()) {
  const due = [];
  const missed = [];
  for (const schedule of schedules) {
    if (!schedule.enabled || !schedule.nextRunAt) continue;
    const late = now - new Date(schedule.nextRunAt);
    if (late < 0) continue;
    (late > MISSED_AFTER_MS ? missed : due).push(schedule);
  }
  return { due, missed };
}

/** Moves a schedule past `now`: records the run (unless skipped) and turns finished one-time schedules off. */
export function advanceSchedule(schedule, now = new Date(), ran = true) {
  const next = nextRun(schedule, now);
  return { ...schedule, lastRun: ran ? now.toISOString() : schedule.lastRun, nextRunAt: next?.toISOString() ?? null, enabled: schedule.enabled && !!next };
}
