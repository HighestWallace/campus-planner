import test from 'node:test';
import assert from 'node:assert/strict';
import { availableSlots, checkPlan, schedule, tokyoNow, weekStart } from '../src/services/study-plan.js';

const settings = {
  week: '2026-11-09', days: [0, 1], startTime: '16:30', endTime: '20:00', dailyMinutes: 60,
};
const courses = [{ day: 0, period: 4 }];
const now = { date: '2026-11-09', time: '15:00' };
const urgent = { id: 'urgent', title: 'レポート', priority: 'normal', dueDate: '2026-11-09', dueTime: '18:20', minutes: 50 };
const flexible = { id: 'flexible', title: '復習', priority: 'high', dueDate: '', dueTime: '', minutes: 80 };
const tasks = [urgent, flexible];

test('a Tokyo week starts on Monday and today’s slots exclude elapsed minutes and classes', () => {
  const current = tokyoNow(new Date('2026-11-08T18:02:00Z'));
  assert.deepEqual(current, { date: '2026-11-09', time: '03:02' });
  assert.equal(weekStart(current.date), settings.week);
  assert.equal(weekStart('2026-11-15'), settings.week);
  assert.deepEqual(availableSlots(settings, courses, { date: current.date, time: '18:10' }), [
    { day: 0, startTime: '18:11', endTime: '20:00' },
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
  assert.deepEqual(checkPlan(settings, tasks, courses, sessions), [{ title: 'レポート', minutes: 20 }]);
});

test('edited plans cannot overlap, exceed availability or daily limits, or miss deadlines', () => {
  const session = { taskId: 'urgent', title: 'レポート', day: 0, startTime: '17:50', endTime: '18:20' };
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, startTime: '17:40' }]), /授業と重複/);
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, endTime: '18:21' }]), /締切/);
  assert.throws(() => checkPlan(settings, tasks, courses, [session, session]), /別の学習予定と重複/);
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, day: 2 }]), /学習できる曜日/);
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, endTime: '20:01' }]), /時間帯/);
  assert.throws(() => checkPlan(settings, tasks, courses, [{ ...session, taskId: 'flexible', endTime: '19:00' }]), /1日の上限/);
});

test('date-only deadlines include evening sessions and overdue tasks remain visible as shortfalls', () => {
  const dateOnly = { ...urgent, dueTime: '', minutes: 60 };
  const overdue = { ...flexible, dueDate: '2026-11-08' };
  const sessions = schedule(settings, [dateOnly, overdue], availableSlots(settings, courses, now));
  assert.equal(sessions[0].endTime, '18:50');
  assert.deepEqual(checkPlan(settings, [dateOnly, overdue], courses, sessions), [{ title: '復習', minutes: 80 }]);
});
