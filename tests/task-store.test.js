import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskStore, TASK_STORAGE_KEY, parseTaskBackup, validateTask, dueStatus, sortTasks, filterTasks, getTaskStats, MAX_TASKS, MAX_TASK_BACKUP_BYTES, assertTaskBackupSize, MAX_SUBTASKS, TASK_SCHEMA_VERSION, subtaskSummary, resolveTaskCourse } from '../src/services/task-store.js';
import { createCourseStore, COURSE_STORAGE_KEY } from '../src/services/course-store.js';

const timestamp = '2026-11-09T03:00:00.000Z';
function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
}
function makeStore(storage = memoryStorage(), clock = () => timestamp) {
  let nextId = 0;
  return createTaskStore(storage, { makeId: () => `task-${++nextId}`, now: clock });
}
function input(overrides = {}) {
  return { title: 'レポート第3回', courseId: 'c1', courseName: 'ネットワーク演習', dueDate: '2026-11-13', dueTime: '17:00', priority: 'normal', notes: 'PDFで提出', ...overrides };
}
const task = (overrides = {}) => validateTask({ id: 't', ...input(), createdAt: timestamp, ...overrides });
const NOW = new Date(2026, 10, 9, 12, 0); // 2026-11-09 12:00 (月)

test('first use is empty and nothing is written', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  assert.deepEqual(store.getTasks(), []);
  assert.deepEqual(store.getStatus(), { updatedAt: null, issue: null });
  assert.equal(storage.getItem(TASK_STORAGE_KEY), null);
});

test('create trims fields, persists, and a new instance restores them', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  const created = store.create(input({ title: '  レポート第3回  ' }));
  assert.equal(created.title, 'レポート第3回');
  assert.equal(created.completed, false);
  assert.equal(created.createdAt, timestamp);
  assert.deepEqual(makeStore(storage).getTasks(), [created]);
});

test('a Todo without course or deadline is valid', () => {
  const created = makeStore().create({ title: '図書館で本を返す' });
  assert.equal(created.courseId, '');
  assert.equal(created.courseName, '');
  assert.equal(created.dueDate, '');
  assert.equal(created.priority, 'normal');
});

test('update keeps ID and createdAt; completion toggles record completedAt', () => {
  const storage = memoryStorage();
  let clock = timestamp;
  const store = makeStore(storage, () => clock);
  const original = store.create(input());
  clock = '2026-11-10T00:00:00.000Z';
  const done = store.setCompleted(original.id, true, original);
  assert.equal(done.completed, true);
  assert.equal(done.completedAt, clock);
  assert.equal(done.createdAt, timestamp);
  clock = '2026-11-11T00:00:00.000Z';
  const edited = store.update(done.id, { ...input({ title: '改題' }), completed: true }, done);
  assert.equal(edited.completedAt, '2026-11-10T00:00:00.000Z', 'editing a completed task keeps its completion time');
  const reopened = store.setCompleted(edited.id, false, edited);
  assert.equal(reopened.completedAt, null);
  assert.deepEqual(makeStore(storage).getTasks(), [reopened]);
});

test('invalid fields are rejected before writing', async (t) => {
  const invalid = [
    { title: '   ' }, { title: 'a'.repeat(81) }, { dueDate: '2026-02-30' }, { dueDate: '11/13' },
    { dueTime: '25:00' }, { dueDate: '', dueTime: '10:00' }, { priority: 'urgent' },
    { courseId: '<bad>' }, { notes: 'a'.repeat(2001) }, { title: 12 },
  ];
  for (const overrides of invalid) {
    await t.test(JSON.stringify(overrides).slice(0, 60), () => {
      const storage = memoryStorage();
      assert.throws(() => makeStore(storage).create(input(overrides)));
      assert.equal(storage.getItem(TASK_STORAGE_KEY), null);
    });
  }
});

test('imported tasks must use a boolean completion flag', () => {
  assert.throws(() => task({ completed: 'yes' }));
});

test('delete persists and never touches the course key', () => {
  const storage = memoryStorage();
  storage.setItem(COURSE_STORAGE_KEY, '{"schemaVersion":1,"courses":[],"updatedAt":null}');
  const store = makeStore(storage);
  const created = store.create(input());
  store.remove(created.id, created);
  assert.deepEqual(makeStore(storage).getTasks(), []);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), '{"schemaVersion":1,"courses":[],"updatedAt":null}');
  assert.throws(() => store.remove(created.id), { code: 'stale' });
});

test('deleting a course keeps linked tasks and their course name', () => {
  const storage = memoryStorage();
  const courses = createCourseStore(storage, { makeId: () => 'c1', now: () => timestamp });
  const course = courses.create({ name: 'ネットワーク演習', day: 0, startTime: '10:40', endTime: '12:10', color: 'sage', category: '専門科目' });
  const tasks = makeStore(storage);
  tasks.create(input({ courseId: course.id }));
  courses.remove(course.id, course);
  const [kept] = makeStore(storage).getTasks();
  assert.equal(kept.courseId, 'c1');
  assert.equal(kept.courseName, 'ネットワーク演習');
  const missing = filterTasks([kept], { course: 'missing', courseIds: new Set(courses.getCourses().map((c) => c.id)) });
  assert.equal(missing.length, 1);
  assert.equal(filterTasks([kept], { course: 'missing', courses: courses.getCourses() }).length, 1);
});

test('a task whose slot was deleted still belongs to the subject while any slot with the same name remains', () => {
  const course = (id, name, day, startTime) => ({ id, name, day, startTime, endTime: '23:00' });
  const timetable = [course('wed', '情報処理', 2, '13:00'), course('mon', '情報処理', 0, '09:00'), course('net', 'ネットワーク演習', 1, '10:40')];
  const linked = task({ courseId: 'gone', courseName: '情報処理' });
  // ID が残っていればそのコマ
  assert.equal(resolveTaskCourse(task({ courseId: 'wed', courseName: '情報処理' }), timetable).id, 'wed');
  // ID が消えても同じ名前の科目があれば、その科目の最初のコマ（曜日・開始時刻順）
  assert.equal(resolveTaskCourse(linked, timetable).id, 'mon');
  // 科目ごと消えた場合と、授業に関係しない Todo は null
  assert.equal(resolveTaskCourse(linked, timetable.filter((c) => c.name !== '情報処理')), null);
  assert.equal(resolveTaskCourse(task({ courseId: 'gone', courseName: '' }), timetable), null);
  assert.equal(resolveTaskCourse(task({ courseId: '', courseName: '' }), timetable), null);
  // 絞り込み：まだ科目があれば「削除済み」に入らず、科目の絞り込みに入ります
  assert.equal(filterTasks([linked], { course: 'missing', courses: timetable }).length, 0);
  assert.equal(filterTasks([linked], { course: 'mon', courses: timetable }).length, 1);
  assert.equal(filterTasks([linked], { course: 'missing', courses: [timetable[2]] }).length, 1);
  // 保存データは変わりません
  assert.equal(linked.courseId, 'gone');
});

test('removeCompleted only deletes finished tasks', () => {
  const store = makeStore();
  const a = store.create(input({ title: 'A' }));
  store.create(input({ title: 'B' }));
  store.setCompleted(a.id, true, a);
  assert.equal(store.removeCompleted(), 1);
  assert.deepEqual(store.getTasks().map((t) => t.title), ['B']);
  assert.equal(store.removeCompleted(), 0);
});

test('due status: overdue, today, soon, later, none, done', () => {
  assert.equal(dueStatus(task({ dueDate: '2026-11-09', dueTime: '09:00' }), NOW), 'overdue');
  assert.equal(dueStatus(task({ dueDate: '2026-11-08', dueTime: '' }), NOW), 'overdue');
  assert.equal(dueStatus(task({ dueDate: '2026-11-09', dueTime: '' }), NOW), 'today', 'a date-only deadline lasts until the end of the day');
  assert.equal(dueStatus(task({ dueDate: '2026-11-09', dueTime: '18:00' }), NOW), 'today');
  assert.equal(dueStatus(task({ dueDate: '2026-11-12', dueTime: '' }), NOW), 'soon');
  assert.equal(dueStatus(task({ dueDate: '2026-11-13', dueTime: '' }), NOW), 'later');
  assert.equal(dueStatus(task({ dueDate: '', dueTime: '' }), NOW), 'none');
  assert.equal(dueStatus(task({ dueDate: '2026-11-01', completed: true }), NOW), 'done');
});

test('sorting puts open tasks by deadline first, undated next, completed last', () => {
  const list = [
    task({ id: 'done', completed: true, completedAt: timestamp, dueDate: '2026-11-01', dueTime: '' }),
    task({ id: 'none', dueDate: '', dueTime: '' }),
    task({ id: 'late', dueDate: '2026-11-20', dueTime: '' }),
    task({ id: 'early-time', dueDate: '2026-11-10', dueTime: '09:00' }),
    task({ id: 'early-day', dueDate: '2026-11-10', dueTime: '' }),
    task({ id: 'none-high', dueDate: '', dueTime: '', priority: 'high' }),
  ];
  assert.deepEqual(sortTasks(list).map((t) => t.id), ['early-time', 'early-day', 'late', 'none-high', 'none', 'done']);
});

test('filters by completion state, overdue and course', () => {
  const list = [
    task({ id: 'a', courseId: 'c1', dueDate: '2026-11-01', dueTime: '' }),
    task({ id: 'b', courseId: '', dueDate: '', dueTime: '' }),
    task({ id: 'c', courseId: 'c2', completed: true, completedAt: timestamp }),
  ];
  const ids = (options) => filterTasks(list, { now: NOW, ...options }).map((t) => t.id);
  assert.deepEqual(ids({ status: 'open' }), ['a', 'b']);
  assert.deepEqual(ids({ status: 'done' }), ['c']);
  assert.deepEqual(ids({ status: 'overdue' }), ['a']);
  assert.deepEqual(ids({ course: 'none' }), ['b']);
  assert.deepEqual(ids({ course: 'c2' }), ['c']);
  assert.deepEqual(getTaskStats(list, NOW), { total: 3, open: 2, done: 1, overdue: 1, dueSoon: 0 });
});

test('backup round trip, and bad imports cannot replace existing tasks', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  store.create(input());
  store.create({ title: 'Todo' });
  const restored = makeStore();
  restored.replace(parseTaskBackup(store.exportJSON()).tasks);
  assert.deepEqual(restored.getTasks(), store.getTasks());
  const before = storage.getItem(TASK_STORAGE_KEY);
  assert.throws(() => store.replace([{ ...store.getTasks()[0], dueDate: 'tomorrow' }]));
  assert.equal(storage.getItem(TASK_STORAGE_KEY), before);
  const good = store.getTasks()[0];
  const invalid = ['{', 'null', '{"schemaVersion":1,"courses":[],"updatedAt":null}',
    JSON.stringify({ schemaVersion: 1, kind: 'tasks', tasks: [good, good] }),
    JSON.stringify({ schemaVersion: 3, kind: 'tasks', tasks: [] })];
  for (const value of invalid) assert.throws(() => parseTaskBackup(value));
});

test('corrupt data is retained, exportable, and blocks ordinary writes', () => {
  const storage = memoryStorage();
  storage.setItem(TASK_STORAGE_KEY, '{corrupt');
  const store = makeStore(storage);
  assert.equal(store.getStatus().issue.code, 'corrupt');
  assert.equal(store.exportJSON(), '{corrupt');
  assert.throws(() => store.create(input()), { code: 'corrupt' });
  assert.equal(storage.getItem(TASK_STORAGE_KEY), '{corrupt');
  store.replace([]);
  assert.equal(store.getStatus().issue, null);
});

test('storage failures keep previous state; blocked storage does not crash', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  const created = store.create(input());
  storage.setItem = () => { throw new Error('quota'); };
  assert.throws(() => store.setCompleted(created.id, true, created), { code: 'storage' });
  assert.deepEqual(store.getTasks(), [created]);
  const blocked = makeStore({ getItem() { throw new Error('denied'); } });
  assert.equal(blocked.getStatus().issue.code, 'unavailable');
  assert.throws(() => blocked.create(input()), { code: 'unavailable' });
});

test('a stale tab cannot overwrite tasks saved in another tab', () => {
  const storage = memoryStorage();
  const first = makeStore(storage);
  const second = createTaskStore(storage, { makeId: () => 'other', now: () => timestamp });
  const original = first.create(input());
  assert.throws(() => second.create(input({ title: '別タブ' })), { code: 'stale' });
  assert.equal(second.getTasks().length, 1, 'stale tab reloads the latest data');
  first.update(original.id, input({ title: '新しい名前' }), original);
  const third = makeStore(storage);
  const latest = third.getTasks()[0];
  assert.throws(() => first.update(original.id, input(), original), { code: 'stale' });
  assert.equal(third.update(latest.id, input({ title: 'OK' }), latest).title, 'OK');
});

test('getTasks returns detached snapshots', () => {
  const store = makeStore();
  store.create(input());
  store.getTasks()[0].title = '外部の変更';
  assert.equal(store.getTasks()[0].title, 'レポート第3回');
});

test('the largest backup the app can export is accepted by the import size check and round-trips', async (t) => {
  const bytes = (text) => Buffer.byteLength(text, 'utf8');
  const largest = (makeText) => Array.from({ length: MAX_TASKS }, (_, i) => validateTask({
    id: `t${i}`.padEnd(100, 'x'), title: makeText(80), courseId: `c${i}`.padEnd(100, 'y'), courseName: makeText(60),
    dueDate: '2026-11-13', dueTime: '17:00', priority: 'high', notes: makeText(2000),
    subtasks: Array.from({ length: MAX_SUBTASKS }, (_, j) => ({ id: `s${i}-${j}`.padEnd(100, 'z'), title: makeText(80), minutes: 1440, done: true })),
    completed: true, completedAt: timestamp, createdAt: timestamp,
  }));
  const cases = {
    // レビューで報告された例：200件×2,000字の日本語メモ（約1.25MB）
    'reviewer example (200 tasks, Japanese notes)': () => largest((n) => 'あ'.repeat(n)).slice(0, 200),
    'max tasks with Japanese text': () => largest((n) => '課'.repeat(n)),
    'max tasks with worst-case JSON escaping': () => largest((n) => 'a\u0001'.repeat(n / 2)),
  };
  for (const [name, build] of Object.entries(cases)) {
    await t.test(name, () => {
      const store = makeStore();
      store.replace(build());
      const exported = store.exportJSON();
      assert.ok(bytes(exported) <= MAX_TASK_BACKUP_BYTES, `${bytes(exported)} bytes exceeds the import limit`);
      assert.doesNotThrow(() => assertTaskBackupSize(bytes(exported)));
      const restored = makeStore();
      restored.replace(parseTaskBackup(exported).tasks);
      assert.deepEqual(restored.getTasks(), store.getTasks());
    });
  }
  assert.ok(bytes(makeStore().exportJSON()) < 1024 * 1024);
  assert.throws(() => assertTaskBackupSize(MAX_TASK_BACKUP_BYTES + 1));
});

test('subtasks get ids on save, persist with the task, and are validated', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  const created = store.create(input({ subtasks: [{ title: ' 資料を集める ', minutes: 45 }, { title: '下書き', minutes: null, done: true }] }));
  assert.deepEqual(created.subtasks, [
    { id: 'task-1', title: '資料を集める', minutes: 45, done: false },
    { id: 'task-2', title: '下書き', minutes: null, done: true },
  ]);
  assert.equal(created.id, 'task-3');
  assert.deepEqual(makeStore(storage).getTasks()[0].subtasks, created.subtasks);
  // 既存のIDは保持し、新しい行だけにIDを付けます。
  const updated = store.update(created.id, { ...created, subtasks: [...created.subtasks, { title: '見直し', minutes: 20 }] }, created);
  assert.deepEqual(updated.subtasks.map((item) => item.id), ['task-1', 'task-2', 'task-4']);
  assert.deepEqual(subtaskSummary(updated), { total: 3, done: 1, minutes: 65, remainingMinutes: 20 + 45 });
  const before = storage.getItem(TASK_STORAGE_KEY);
  for (const subtasks of [
    [{ title: '', minutes: 10 }],
    [{ title: 'x', minutes: 0 }],
    [{ title: 'x', minutes: 1.5 }],
    [{ title: 'x', minutes: 1441 }],
    [{ title: 'x', done: 'yes' }],
    [{ title: 'あ'.repeat(81) }],
    Array.from({ length: MAX_SUBTASKS + 1 }, (_, i) => ({ title: `作業${i}` })),
    [{ id: 'dup', title: 'a' }, { id: 'dup', title: 'b' }],
    'not-an-array',
  ]) {
    assert.throws(() => store.update(updated.id, { ...updated, subtasks }, updated), undefined, JSON.stringify(subtasks).slice(0, 60));
  }
  assert.equal(storage.getItem(TASK_STORAGE_KEY), before);
});

test('version 1 data without subtasks still loads, and saving writes the current version', () => {
  const storage = memoryStorage();
  const old = { id: 'old1', title: '旧データ', courseId: '', courseName: '', dueDate: '', dueTime: '', priority: 'normal', notes: '', completed: false, completedAt: null, createdAt: timestamp };
  storage.setItem(TASK_STORAGE_KEY, JSON.stringify({ schemaVersion: 1, kind: 'tasks', tasks: [old], updatedAt: timestamp }));
  const store = makeStore(storage);
  assert.equal(store.getStatus().issue, null);
  assert.deepEqual(store.getTasks()[0].subtasks, []);
  store.setCompleted('old1', true, store.getTasks()[0]);
  assert.equal(JSON.parse(storage.getItem(TASK_STORAGE_KEY)).schemaVersion, TASK_SCHEMA_VERSION);
  assert.deepEqual(parseTaskBackup(JSON.stringify({ schemaVersion: 1, kind: 'tasks', tasks: [old] })).tasks[0].subtasks, []);
});
