import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExtractInput, normalizeExtraction, buildDecomposeInput, reconcileSubtasks, subtaskKey, calendarFrom, formatMinutes } from '../src/services/task-ai.js';
import { MAX_SUBTASKS } from '../src/services/task-store.js';

const NOW = new Date(2026, 10, 12, 9, 30); // 2026-11-12（木）
const context = { text: '金曜までにレポート', courseIds: ['c1', 'c2'], today: '2026-11-12' };

test('extract input carries the text, today, a 3-week calendar and grouped courses', () => {
  const input = buildExtractInput(`  ${'あ'.repeat(600)}  `, [{ id: 'c1', name: '情報処理', slots: [{ day: 0, startTime: '09:00', endTime: '10:30' }], extra: 'x' }], NOW);
  assert.equal(input.text.length, 500);
  assert.equal(input.today, '2026-11-12');
  assert.equal(input.calendar.length, 21);
  assert.deepEqual(input.calendar.slice(0, 2), [{ date: '2026-11-12', weekday: '木' }, { date: '2026-11-13', weekday: '金' }]);
  assert.deepEqual(input.courses, [{ id: 'c1', name: '情報処理', slots: [{ day: 0, startTime: '09:00', endTime: '10:30' }] }]);
  // 月末・年末をまたいでも日付が正しいこと
  assert.deepEqual(calendarFrom(new Date(2026, 11, 31), 2), [{ date: '2026-12-31', weekday: '木' }, { date: '2027-01-01', weekday: '金' }]);
});

test('a clean extraction fills the dialog values and keeps the AI uncertainty notes', () => {
  const { values, uncertain } = normalizeExtraction({
    title: ' 情報処理 レポート ', courseId: 'c1', dueDate: '2026-11-13', dueTime: '13:00', priority: 'high', notes: 'A4・2枚、Moodleで提出',
    uncertain: [{ field: 'priority', reason: '重要度が明記されていません' }, { field: 'bogus', reason: 'x' }, null],
  }, context);
  assert.deepEqual(values, { title: '情報処理 レポート', courseId: 'c1', dueDate: '2026-11-13', dueTime: '13:00', priority: 'high', notes: 'A4・2枚、Moodleで提出' });
  assert.deepEqual(uncertain, [{ field: 'priority', label: '優先度', reason: '重要度が明記されていません' }]);
});

test('invalid or unsafe AI values are dropped and flagged for the user to check', () => {
  const { values, uncertain } = normalizeExtraction({
    title: '', courseId: 'not-in-timetable', dueDate: '2026-02-30', dueTime: '25:00', priority: 'urgent', notes: 42,
    uncertain: [{ field: 'dueDate', reason: 'AIの説明' }],
  }, context);
  assert.deepEqual(values, { title: '金曜までにレポート', courseId: '', dueDate: '', dueTime: '', priority: 'normal', notes: '' });
  const byField = Object.fromEntries(uncertain.map((item) => [item.field, item.reason]));
  assert.match(byField.title, /文章を入れています/);
  assert.match(byField.courseId, /時間割にない授業/);
  assert.match(byField.dueDate, /形式/); // アプリ側の判定が AI の説明より優先されます
  assert.match(byField.dueTime, /形式/);
});

test('a past due date, or a time without a date, is flagged', () => {
  const past = normalizeExtraction({ title: '課題', courseId: '', dueDate: '2026-11-01', dueTime: '', priority: 'normal', notes: '', uncertain: [] }, context);
  assert.equal(past.values.dueDate, '2026-11-01');
  assert.match(past.uncertain.find((item) => item.field === 'dueDate').reason, /今日より前/);
  const timeOnly = normalizeExtraction({ title: '課題', dueTime: '17:00' }, context);
  assert.equal(timeOnly.values.dueTime, '');
  assert.match(timeOnly.uncertain.find((item) => item.field === 'dueDate').reason, /締切日が分かりません/);
  assert.throws(() => normalizeExtraction(null, context));
  assert.throws(() => normalizeExtraction([], context));
});

test('decompose input sends the current subtasks with minutes and done state', () => {
  const input = buildDecomposeInput({ title: ' レポート ', courseName: '情報処理', dueDate: '2026-11-13', dueTime: '', notes: 'A4' },
    [{ id: 's1', title: '資料を集める', minutes: 45, done: true }, { title: '構成を考える' }, { title: '' }], NOW);
  assert.deepEqual(input, { title: 'レポート', courseName: '情報処理', dueDate: '2026-11-13', dueTime: '', notes: 'A4', today: '2026-11-12',
    existing: [{ title: '資料を集める', minutes: 45, done: true }, { title: '構成を考える', minutes: null, done: false }] });
});

test('re-decomposing replaces the list: kept items inherit id, done and minutes; others are removed or added', () => {
  const existing = [
    { id: 's1', title: '資料を集める', minutes: 40, done: true },   // 残す（完了・時間を引き継ぐ）
    { id: 's2', title: '構成を考える', minutes: null, done: false }, // 残す（時間は AI の値で補う）
    { id: 's3', title: '図書館に行く', minutes: 30, done: false },   // 外す
  ];
  const { subtasks, kept, added, removed } = reconcileSubtasks({ subtasks: [
    { title: '資料を集める', minutes: 90 },
    { title: '構成を考える。', minutes: 25 },  // 語尾の句読点だけ違う → 同じ作業
    { title: '下書きを書く', minutes: '90' },
    { title: '下書きを書く', minutes: 10 },    // 提案内の重複
    { title: '', minutes: 10 },
    { title: '見直す', minutes: -5 },
    { title: '長時間', minutes: 99999 },
  ] }, existing);
  assert.deepEqual(subtasks, [
    { id: 's1', title: '資料を集める', minutes: 40, done: true },
    { id: 's2', title: '構成を考える', minutes: 25, done: false },
    { title: '下書きを書く', minutes: 90, done: false },
    { title: '見直す', minutes: null, done: false },
    { title: '長時間', minutes: 1440, done: false },
  ]);
  assert.deepEqual({ kept, added, removed }, { kept: 2, added: 3, removed: 1 });
});

test('completed subtasks are never dropped, and names match across width, spaces and trailing punctuation', () => {
  assert.equal(subtaskKey('資料を　集める。'), subtaskKey('資料を集める'));
  assert.equal(subtaskKey('ＰＤＦで提出する！'), subtaskKey('pdfで提出する'));
  assert.notEqual(subtaskKey('資料集め'), subtaskKey('資料を集める'));
  // AI が完了済みの作業を言い換えた場合も、完了の記録は先頭に残ります。
  const { subtasks, kept, added, removed } = reconcileSubtasks({ subtasks: [{ title: '資料集め', minutes: 30 }, { title: '下書き', minutes: 60 }] },
    [{ id: 's1', title: '資料を集める', minutes: 40, done: true }, { id: 's2', title: '要約', minutes: 20, done: false }]);
  assert.deepEqual(subtasks.map((item) => [item.id ?? '', item.title, item.done]), [['s1', '資料を集める', true], ['', '資料集め', false], ['', '下書き', false]]);
  assert.deepEqual({ kept, added, removed }, { kept: 1, added: 2, removed: 1 });
});

test('the reconciled list is capped at 20, and empty or malformed results are rejected without changes', () => {
  const many = { subtasks: Array.from({ length: 30 }, (_, i) => ({ title: `作業${i}`, minutes: 10 })) };
  assert.equal(reconcileSubtasks(many).subtasks.length, MAX_SUBTASKS);
  const full = Array.from({ length: MAX_SUBTASKS }, (_, i) => ({ id: `s${i}`, title: `既存${i}`, minutes: 10, done: false }));
  // 20件ある状態でも分け直せます（以前は「20件まで」で止めていました）。
  const redone = reconcileSubtasks({ subtasks: [{ title: '既存0' }, { title: '新しい作業', minutes: 15 }] }, full);
  assert.deepEqual(redone.subtasks.map((item) => item.title), ['既存0', '新しい作業']);
  assert.equal(redone.removed, MAX_SUBTASKS - 1);
  assert.throws(() => reconcileSubtasks({ subtasks: [] }, full), /取得できませんでした/);
  assert.throws(() => reconcileSubtasks({ subtasks: [{ title: '  ' }] }, full), /取得できませんでした/);
  assert.throws(() => reconcileSubtasks({ tasks: [] }), /形式/);
  assert.throws(() => reconcileSubtasks(null), /形式/);
});

test('minutes are shown as hours and minutes', () => {
  assert.equal(formatMinutes(0), '0分');
  assert.equal(formatMinutes(45), '45分');
  assert.equal(formatMinutes(120), '2時間');
  assert.equal(formatMinutes(135), '2時間15分');
});
