// Date-range helpers. The browser sends calendar days (YYYY-MM-DD) plus its UTC offset
// (Date#getTimezoneOffset, minutes), so "today" means the user's today, not the server's.
const KEY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

const parseKey = (k) => {
  if (!KEY.test(k)) return null;
  const [y, m, d] = k.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? t : null;
};

// Returns { start, end } (end exclusive) or { error }. If from/to are both missing and `required` is false -> {}.
exports.dayRange = ({ from, to, tz }, { required = false } = {}) => {
  if (!from && !to) return required ? { error: 'Select a date range.' } : {};
  const f = parseKey(from);
  const t = parseKey(to || from);
  if (f === null || t === null) return { error: 'Dates must be valid and formatted as YYYY-MM-DD.' };
  if (f > t) return { error: 'The start date must be on or before the end date.' };
  if ((t - f) / 864e5 + 1 > MAX_DAYS) return { error: `Please choose a range of at most ${MAX_DAYS} days.` };
  const offset = Number.isFinite(Number(tz)) && Math.abs(Number(tz)) <= 840 ? Number(tz) : 0;
  return { start: new Date(f + offset * 60000), end: new Date(t + 864e5 + offset * 60000), offset, days: (t - f) / 864e5 + 1, fromMs: f };
};

// YYYY-MM-DD of a Date in the user's timezone.
exports.localKey = (date, offset) => new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
