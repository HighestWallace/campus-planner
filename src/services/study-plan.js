import { periods } from '../data/timetable.js';

const priorities = { high: 0, normal: 1, low: 2 };
const tokyo = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function tokyoNow(now = new Date()) {
  const { year, month, day, hour, minute } = Object.fromEntries(tokyo.formatToParts(now).map(({ type, value }) => [type, value]));
  return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` };
}

function asDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function weekStart(value) {
  const date = asDate(value);
  if (!date) return '';
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  const monday = date.toISOString().slice(0, 10);
  return asDate(monday) && asDate(dateInWeek(monday, 6)) ? monday : '';
}

export function dateInWeek(week, day) {
  const date = asDate(week);
  date.setUTCDate(date.getUTCDate() + day);
  return date.toISOString().slice(0, 10);
}

function minutes(time) {
  if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}

function clock(value) {
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

function classesOn(courses, day) {
  return courses.filter((course) => course.day === day)
    .map((course) => periods[course.period])
    .sort((a, b) => a.start.localeCompare(b.start));
}

export function checkConditions(settings, tasks) {
  if (!settings.week || weekStart(settings.week) !== settings.week) throw new Error('対象の週を選択してください。');
  if (!settings.days.length) throw new Error('学習する曜日を1つ以上選択してください。');
  if (!(minutes(settings.startTime) < minutes(settings.endTime))) throw new Error('終了時間は開始時間より後に設定してください。');
  if (!Number.isInteger(settings.dailyMinutes) || settings.dailyMinutes < 5 || settings.dailyMinutes > 720) {
    throw new Error('1日の上限は5〜720分で入力してください。');
  }
  if (!tasks.length) throw new Error('計画に含める未完了の課題を選択してください。');
  if (tasks.some((task) => !Number.isInteger(task.minutes) || task.minutes < 5 || task.minutes > 10080)) {
    throw new Error('課題の見積もり時間は5〜10080分で入力してください。');
  }
}

export function availableSlots(settings, courses, now = tokyoNow()) {
  return [...settings.days].sort((a, b) => a - b).flatMap((day) => {
    const date = dateInWeek(settings.week, day);
    if (date < now.date) return [];
    const end = minutes(settings.endTime);
    let start = Math.max(minutes(settings.startTime), date === now.date ? minutes(now.time) + 1 : 0);
    const slots = [];
    for (const period of classesOn(courses, day)) {
      const nextEnd = Math.min(end, minutes(period.start));
      if (start < nextEnd) slots.push({ day, startTime: clock(start), endTime: clock(nextEnd) });
      start = Math.max(start, minutes(period.end));
    }
    if (start < end) slots.push({ day, startTime: clock(start), endTime: clock(end) });
    return slots;
  });
}

function deadline(task) {
  return task.dueDate ? `${task.dueDate}T${task.dueTime || '23:59'}` : '';
}

export function schedule(settings, tasks, slots, advice = {}) {
  const suggestions = new Map();
  for (const item of Array.isArray(advice.tasks) ? advice.tasks.slice(0, 20) : []) {
    if (Number.isInteger(item?.task) && tasks[item.task - 1] && typeof item.title === 'string' && item.title.trim()) {
      const id = tasks[item.task - 1].id;
      if (!suggestions.has(id)) suggestions.set(id, { rank: suggestions.size, title: item.title.trim().slice(0, 80) });
    }
  }
  const dayOrder = Array.isArray(advice.dayOrder) ? advice.dayOrder.filter((day) => settings.days.includes(day)) : [];
  const order = (day) => dayOrder.includes(day) ? dayOrder.indexOf(day) : dayOrder.length + day;
  const weekEnd = dateInWeek(settings.week, 6);
  const effectiveDeadline = (task) => task.dueDate && task.dueDate <= weekEnd ? deadline(task) : '9999';
  const sorted = [...tasks].sort((a, b) => effectiveDeadline(a).localeCompare(effectiveDeadline(b))
    || (suggestions.get(a.id)?.rank ?? Infinity) - (suggestions.get(b.id)?.rank ?? Infinity)
    || priorities[a.priority] - priorities[b.priority]);
  const days = Array(7).fill(settings.dailyMinutes);
  const free = slots.map((slot) => ({ day: slot.day, date: dateInWeek(settings.week, slot.day), start: minutes(slot.startTime), end: minutes(slot.endTime) }));
  const preferred = [...free].sort((a, b) => order(a.day) - order(b.day));
  const sessions = [];
  for (const task of sorted) {
    let remaining = task.minutes;
    for (const slot of effectiveDeadline(task) === '9999' ? preferred : free) {
      if (!remaining) break;
      if (task.dueDate && slot.date > task.dueDate) continue;
      const until = slot.date === task.dueDate ? Math.min(slot.end, minutes(task.dueTime || '23:59')) : slot.end;
      const duration = Math.min(until - slot.start, days[slot.day], remaining);
      if (duration <= 0) continue;
      sessions.push({
        taskId: task.id, title: suggestions.get(task.id)?.title ?? task.title, day: slot.day,
        startTime: clock(slot.start), endTime: clock(slot.start + duration),
      });
      remaining -= duration;
      days[slot.day] -= duration;
      slot.start += duration;
    }
  }
  return sessions.sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime));
}

export function checkPlan(settings, tasks, courses, sessions) {
  checkConditions(settings, tasks);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const used = new Map();
  const byDay = Array.from({ length: 7 }, () => []);
  for (const [index, session] of sessions.entries()) {
    const prefix = `${index + 1}件目の予定`;
    const { day, startTime, endTime } = session;
    const start = minutes(startTime);
    const end = minutes(endTime);
    const task = taskById.get(session.taskId);
    if (!task) throw new Error(`${prefix}の課題を選び直してください。`);
    if (!session.title.trim()) throw new Error(`${prefix}の作業名を入力してください。`);
    if (!settings.days.includes(day)) throw new Error(`${prefix}は学習できる曜日を選択してください。`);
    if (!(start < end && start >= minutes(settings.startTime) && end <= minutes(settings.endTime))) {
      throw new Error(`${prefix}は設定した時間帯の範囲で、開始と終了を入力してください。`);
    }
    if (classesOn(courses, day).some((period) => startTime < period.end && period.start < endTime)) {
      throw new Error(`${prefix}が授業と重複しています。`);
    }
    if (task.dueDate && `${dateInWeek(settings.week, day)}T${endTime}` > deadline(task)) {
      throw new Error(`${prefix}が「${task.title}」の締切を過ぎています。`);
    }
    if (byDay[day].some((other) => start < other.end && other.start < end)) {
      throw new Error(`${prefix}が別の学習予定と重複しています。`);
    }
    byDay[day].push({ start, end });
    used.set(task.id, (used.get(task.id) ?? 0) + end - start);
  }
  for (const [day, blocks] of byDay.entries()) {
    if (blocks.reduce((total, block) => total + block.end - block.start, 0) > settings.dailyMinutes) {
      throw new Error(`${dateInWeek(settings.week, day)} の学習時間が1日の上限を超えています。`);
    }
  }
  return tasks.filter((task) => (used.get(task.id) ?? 0) < task.minutes)
    .map((task) => ({ title: task.title, minutes: task.minutes - (used.get(task.id) ?? 0) }));
}
