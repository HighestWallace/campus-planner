const pad = (value) => String(value).padStart(2, '0');

export function localDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function localNow(now = new Date()) {
  return { date: localDate(now), time: `${pad(now.getHours())}:${pad(now.getMinutes())}` };
}

export function isClockTime(value) {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}
