import { clockMinutes as minutes, isTimeRange, localNow, timesOverlap } from './local-time.js';
import { subtaskSummary } from './task-store.js';

const priorities = { high: 0, normal: 1, low: 2 };
export const DEFAULT_TASK_MINUTES = 60;
const MAX_TASK_MINUTES = 10080;

/**
 * 課題の見積もり時間の初期値：サブタスクがあれば未完了サブタスクの目安時間の合計、なければ60分。
 * 「AIで分解」で出した目安時間が、そのまま学習計画の作業時間になります（上限10080分）。
 */
export function defaultEstimateMinutes(task) {
  const remaining = subtaskSummary(task).remainingMinutes;
  return remaining > 0 ? Math.min(remaining, MAX_TASK_MINUTES) : DEFAULT_TASK_MINUTES;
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

function clock(value) {
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

function classesOn(courses, day) {
  return courses.filter((course) => course.day === day);
}

export function isBlockedTime(block) {
  return Number.isInteger(block?.day) && block.day >= 0 && block.day < 7 && isTimeRange(block);
}

function blockedOn(settings, day) {
  return (settings.blockedTimes ?? []).filter((block) => block.day === day);
}

export function checkConditions(settings, tasks) {
  if (!settings.week || weekStart(settings.week) !== settings.week) throw new Error('対象の週を選択してください。');
  if (!settings.days.length) throw new Error('学習する曜日を1つ以上選択してください。');
  if (!(minutes(settings.startTime) < minutes(settings.endTime))) throw new Error('終了時間は開始時間より後に設定してください。');
  if (!Number.isInteger(settings.dailyMinutes) || settings.dailyMinutes < 1 || settings.dailyMinutes > 720) {
    throw new Error('1日の上限は1〜720分で入力してください。');
  }
  if (!tasks.length) throw new Error('計画に含める未完了の課題を選択してください。');
  if (tasks.some((task) => !Number.isInteger(task.minutes) || task.minutes < 1 || task.minutes > 10080)) {
    throw new Error('課題の見積もり時間は1〜10080分で入力してください。');
  }
}

// 今日の予定は「今から10分後」以降に置きます。1分後だと、結果を確認・保存するまでに開始時刻が過ぎてしまうためです。
const TODAY_MARGIN_MINUTES = 10;

export function availableSlots(settings, courses, now = localNow()) {
  return [...settings.days].sort((a, b) => a - b).flatMap((day) => {
    const date = dateInWeek(settings.week, day);
    if (date < now.date) return [];
    const end = minutes(settings.endTime);
    let start = Math.max(minutes(settings.startTime), date === now.date ? minutes(now.time) + TODAY_MARGIN_MINUTES : 0);
    const slots = [];
    const occupied = classesOn(courses, day).concat(blockedOn(settings, day))
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (const block of occupied) {
      const nextEnd = Math.min(end, minutes(block.startTime));
      if (start < nextEnd) slots.push({ day, startTime: clock(start), endTime: clock(nextEnd) });
      start = Math.max(start, minutes(block.endTime));
    }
    if (start < end) slots.push({ day, startTime: clock(start), endTime: clock(end) });
    return slots;
  });
}

function deadline(task) {
  return task.dueDate ? `${task.dueDate}T${task.dueTime || '23:59'}` : '';
}

export function schedule(settings, tasks, slots, advice = {}, requestedTasks = tasks) {
  const suggestions = new Map();
  const latestTitles = new Map(tasks.map((task) => [task.id, task.title]));
  for (const item of Array.isArray(advice.tasks) ? advice.tasks.slice(0, 20) : []) {
    const requested = Number.isInteger(item?.task) ? requestedTasks[item.task - 1] : undefined;
    if (!requested || latestTitles.get(requested.id) !== requested.title || suggestions.has(requested.id)) continue;
    if (typeof item.title === 'string' && item.title.trim()) {
      suggestions.set(requested.id, { rank: suggestions.size, title: item.title.trim().slice(0, 80) });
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
  const preferred = slots.map((slot) => ({ day: slot.day, date: dateInWeek(settings.week, slot.day), start: minutes(slot.startTime), end: minutes(slot.endTime) }))
    .sort((a, b) => order(a.day) - order(b.day) || a.start - b.start);
  const sessions = [];
  for (const task of sorted) {
    let remaining = task.minutes;
    for (const slot of preferred) {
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

export function checkPlan(settings, tasks, courses, sessions, now = localNow()) {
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
      throw new Error(`${prefix}の開始・終了時刻を、設定した時刻の範囲内にしてください。`);
    }
    const date = dateInWeek(settings.week, day);
    if (date < now.date || (date === now.date && startTime <= now.time)) {
      throw new Error(`${prefix}の開始時刻が過ぎています。`);
    }
    if (classesOn(courses, day).some((course) => timesOverlap(session, course))) {
      throw new Error(`${prefix}が授業と重複しています。`);
    }
    if (blockedOn(settings, day).some((block) => timesOverlap(session, block))) {
      throw new Error(`${prefix}が学習できない時間と重複しています。`);
    }
    if (task.dueDate && `${date}T${endTime}` > deadline(task)) {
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
