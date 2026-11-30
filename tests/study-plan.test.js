import test from 'node:test';
import assert from 'node:assert/strict';
import { availableSlots, checkPlan, defaultEstimateMinutes, schedule, weekStart } from '../src/services/study-plan.js';
import { localNow } from '../src/services/local-time.js';

const settings = {
  week: '2026-11-09', days: [0, 1], startTime: '16:30', endTime: '20:00', dailyMinutes: 60,
};
const courses = [{ day: 0, startTime: '16:20', endTime: '17:50' }];
const now = { date: '2026-11-09', time: '15:00' };
const urgent = { id: 'urgent', title: 'レポート', priority: 'normal', dueDate: '2026-11-09', dueTime: '18:20', minutes: 50 };
const flexible = { id: 'flexible', title: '復習', priority: 'high', dueDate: '', dueTime: '', minutes: 80 };
const tasks = [urgent, flexible];

test('the local week starts on Monday and today’s slots start 10 minutes from now and exclude classes', () => {
  const current = localNow(new Date(2026, 10, 9, 3, 2));
  assert.deepEqual(current, { date: '2026-11-09', time: '03:02' });
  assert.equal(weekStart(current.date), settings.week);
  assert.equal(weekStart('2026-11-15'), settings.week);
  assert.deepEqual(availableSlots(settings, courses, { date: current.date, time: '18:10' }), [
    { day: 0, startTime: '18:20', endTime: '20:00' },
    { day: 1, startTime: '16:30', endTime: '20:00' },
  ]);
});

test('a deadline takes priority over AI advice and shortfalls use the actual scheduled time', () => {
  const sessions = schedule(settings, tasks, availableSlots(settings, courses, now), {
    tasks: [{ task: 2, title: '演習問題を復習する' }, { task: 1, title: '下書きを書く' }],
    dayOrder: [1, 0],
  });
  assert.deepEqual(sessions, [
    { taskId: 'urgent', title: '下書きを書く', day: 0, startTime: '17:50', endTime: '18:20' },
    { taskId: 'flexible', title: '演習問題を復習する', day: 0, startTime: '18:20', endTime: '18:40' },
    { taskId: 'flexible', title: '演習問題を復習する', day: 1, startTime: '16:30', endTime: '17:30' },
  ]);
  assert.deepEqual(checkPlan(settings, tasks, courses, sessions, now), [{ title: 'レポート', minutes: 20 }]);
});

test('edited plans cannot overlap, exceed availability or daily limits, or miss deadlines', () => {
  const session = { taskId: 'urgent', title: 'レポート', day: 0, startTime: '17:50', endTime: '18:20' };
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, startTime: '17:40' }], now), /授業と重複/);
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, endTime: '18:21' }], now), /締切/);
  assert.throws(() => checkPlan(settings, tasks, courses, [session, session], now), /別の学習予定と重複/);
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, day: 2 }], now), /学習できる曜日/);
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, endTime: '20:01' }], now), /設定した時刻/);
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, taskId: 'flexible', endTime: '19:00' }], now), /1日の上限/);
});

test('date-only deadlines include evening sessions and overdue tasks remain visible as shortfalls', () => {
  const dateOnly = { ...urgent, dueTime: '', minutes: 60 };
  const overdue = { ...flexible, dueDate: '2026-11-08' };
  const sessions = schedule(settings, [dateOnly, overdue], availableSlots(settings, courses, now));
  assert.equal(sessions[0].endTime, '18:50');
  assert.deepEqual(checkPlan(settings, [dateOnly, overdue], courses, sessions, now), [{ title: '復習', minutes: 80 }]);
});

test('manual sessions cannot start on a past day or in an elapsed minute', () => {
  const session = { taskId: 'urgent', title: 'レポート', day: 0, startTime: '17:50', endTime: '18:20' };
  assert.throws(() => checkPlan(settings, tasks, courses, [session], { date: '2026-11-10', time: '09:00' }), /開始時刻が過ぎ/);
  assert.throws(() => checkPlan(settings, tasks, courses, [session], { date: now.date, time: '17:50' }), /開始時刻が過ぎ/);
  assert.doesNotThrow(() => checkPlan(settings, tasks, courses, [session], { date: now.date, time: '17:49' }));
});

test('AI advice stays with the original task when a different task disappears during the request', () => {
  const latest = [flexible];
  const slots = availableSlots(settings, courses, now);
  const sessions = schedule(settings, latest, slots, {
    tasks: [{ task: 1, title: '削除された課題の提案' }, { task: 2, title: '復習問題を解く' }],
  }, tasks);
  assert.ok(sessions.length);
  assert.ok(sessions.every((session) => session.taskId === flexible.id && session.title === '復習問題を解く'));
});

test('work mornings are unavailable during generation and after editing a plan', () => {
  const blockedTimes = [1, 2, 4].map((day) => ({ day, startTime: '00:00', endTime: '12:00' }));
  const conditions = { ...settings, days: [1, 2, 4], startTime: '07:30', endTime: '20:00', dailyMinutes: 90, blockedTimes };
  const task = { ...flexible, minutes: 270 };
  const sessions = schedule(conditions, [task], availableSlots(conditions, [], now));
  assert.deepEqual(sessions.map(({ day, startTime }) => [day, startTime]), [[1, '12:00'], [2, '12:00'], [4, '12:00']]);
  assert.deepEqual(checkPlan(conditions, [task], [], sessions, now), []);
  assert.throws(() => checkPlan(conditions, [task], [], [{ ...sessions[0], startTime: '07:30', endTime: '08:10' }], now), /学習できない時間/);
});

test('weekends take priority even for a task due within the selected week', () => {
  const conditions = { ...settings, days: [1, 5, 6], dailyMinutes: 90 };
  const task = { ...flexible, dueDate: '2026-11-15', minutes: 200 };
  const slots = availableSlots(conditions, [], now);
  const sessions = schedule(conditions, [task], slots, { dayOrder: [5, 6, 1] });
  assert.deepEqual(sessions.map(({ day, endTime }) => [day, endTime]), [[1, '16:50'], [5, '18:00'], [6, '18:00']]);
  const earlier = schedule(conditions, [{ ...task, dueDate: '2026-11-10' }], slots, { dayOrder: [5, 6, 1] });
  assert.deepEqual(earlier.map(({ day }) => day), [1]);
});

test('scheduling and save validation use each time boundary returned by AI', () => {
  const blockedTimes = [
    { day: 1, startTime: '08:15', endTime: '11:45' },
    { day: 5, startTime: '00:00', endTime: '10:30' },
    { day: 6, startTime: '00:00', endTime: '11:15' },
  ];
  const conditions = { ...settings, days: [1, 5, 6], startTime: '08:15', dailyMinutes: 90, blockedTimes };
  const task = { ...flexible, minutes: 270 };
  const sessions = schedule(conditions, [task], availableSlots(conditions, [], now), { dayOrder: [5, 6, 1] });
  assert.deepEqual(sessions.map(({ day, startTime }) => [day, startTime]), [[1, '11:45'], [5, '10:30'], [6, '11:15']]);
  assert.deepEqual(checkPlan(conditions, [task], [], sessions, now), []);
  assert.throws(() => checkPlan(conditions, [task], [], [{ ...sessions[2], startTime: '10:45' }], now), /学習できない時間/);
});

test('a class and a study session can be separated by an exact one-minute boundary', () => {
  const conditions = { ...settings, days: [1], startTime: '09:13', endTime: '09:17', dailyMinutes: 1 };
  const classes = [{ day: 1, startTime: '09:13', endTime: '09:16' }];
  const task = { ...flexible, minutes: 1 };
  const sessions = schedule(conditions, [task], availableSlots(conditions, classes, now));
  assert.deepEqual(sessions.map(({ startTime, endTime }) => [startTime, endTime]), [['09:16', '09:17']]);
  assert.deepEqual(checkPlan(conditions, [task], classes, sessions, now), []);
  assert.throws(() => checkPlan(conditions, [task], classes, [{ ...sessions[0], startTime: '09:15', endTime: '09:16' }], now), /授業と重複/);
});

test('the default estimate is the remaining subtask minutes, falling back to 60', () => {
  const sub = (minutes, done = false) => ({ id: `s${minutes}${done}`, title: 'x', minutes, done });
  assert.equal(defaultEstimateMinutes({}), 60);
  assert.equal(defaultEstimateMinutes({ subtasks: [] }), 60);
  assert.equal(defaultEstimateMinutes({ subtasks: [sub(45, true), sub(30), sub(90), sub(null)] }), 120);
  assert.equal(defaultEstimateMinutes({ subtasks: [sub(45, true)] }), 60); // すべて完了 → 60分
  assert.equal(defaultEstimateMinutes({ subtasks: [sub(null)] }), 60); // 目安時間なし → 60分
  assert.equal(defaultEstimateMinutes({ subtasks: Array.from({ length: 20 }, (_, i) => ({ ...sub(1440), id: `s${i}` })) }), 10080);
});
