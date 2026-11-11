import test from 'node:test';
import assert from 'node:assert/strict';
import { createCourseStore, COURSE_STORAGE_KEY, parseBackup, getTimetableStats, validateCourse } from '../src/services/course-store.js';
import { escapeHtml } from '../src/components/html.js';
import { demoCourses } from '../src/data/demo.js';

const timestamp = '2026-10-31T03:00:00.000Z';
function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
}
function makeStore(storage = memoryStorage()) {
  let nextId = 0;
  return createCourseStore(storage, { makeId: () => `course-${++nextId}`, now: () => timestamp });
}
function input(overrides = {}) {
  return { name: 'ネットワーク演習', day: 0, startTime: '10:40', endTime: '12:10', room: '302', teacher: '田中先生', color: 'sage', category: '専門科目', code: 'NET201', notes: 'PCを持参', ...overrides };
}
const snapshot = (courses, extras = {}) => JSON.stringify({ schemaVersion: 2, courses, updatedAt: timestamp, ...extras });

test('first use is empty and does not silently save demo data', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  assert.deepEqual(store.getCourses(), []);
  assert.deepEqual(store.getStatus(), { updatedAt: null, issue: null });
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), null);
});

test('create persists all fields and a new instance restores them', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  const course = store.create(input({ name: '  ネットワーク演習  ', notes: '  PCを持参  ' }));
  assert.equal(course.name, 'ネットワーク演習');
  assert.equal(course.notes, 'PCを持参');
  const restored = makeStore(storage);
  assert.deepEqual(restored.getCourses(), [course]);
  assert.equal(restored.getStatus().updatedAt, timestamp);
});

test('update retains the ID, permits the original slot, and persists changed fields', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  const original = store.create(input());
  const changed = store.update(original.id, input({ name: 'ネットワーク実習', color: 'peach', notes: '新しいメモ' }), original);
  assert.equal(changed.id, original.id);
  assert.equal(changed.notes, '新しいメモ');
  assert.deepEqual(makeStore(storage).getCourses(), [changed]);
});

test('creating a course at overlapping times leaves storage and state unchanged', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  store.create(input({ day: 5 }));
  const before = storage.getItem(COURSE_STORAGE_KEY);
  assert.throws(() => store.create(input({ day: 5, startTime: '12:09', endTime: '12:11', name: '別の授業' })), (error) => error.code === 'conflict' && error.message.includes('土曜日') && error.message.includes('ネットワーク演習'));
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), before);
  assert.equal(store.getCourses().length, 1);
});

test('moving a course into a conflict is rejected and adjacent minutes are allowed', () => {
  const store = makeStore();
  const first = store.create(input());
  const second = store.create(input({ day: 1, name: '情報数学' }));
  assert.throws(() => store.update(second.id, input(), second), { code: 'conflict' });
  const moved = store.update(second.id, input({ day: 0, startTime: '12:10', endTime: '12:11' }), second);
  assert.equal(moved.startTime, '12:10');
  assert.equal(moved.endTime, '12:11');
  assert.equal(store.getCourses()[0].id, first.id);
});

test('deletion persists and never touches the teammate’s separate task key', () => {
  const storage = memoryStorage();
  storage.setItem('campus-planner.tasks.v1', '{"tasks":[{"courseId":"course-1"}]}');
  const store = makeStore(storage);
  const course = store.create(input());
  store.remove(course.id, course);
  assert.deepEqual(makeStore(storage).getCourses(), []);
  assert.equal(storage.getItem('campus-planner.tasks.v1'), '{"tasks":[{"courseId":"course-1"}]}');
  assert.throws(() => store.remove(course.id), { code: 'stale' });
});

test('invalid course fields are rejected before writing', async (t) => {
  const invalid = [
    { name: '   ' }, { name: 'a'.repeat(61) }, { day: -1 }, { day: 7 }, { day: '1' },
    { startTime: '09:00:59' }, { endTime: '10:40' }, { endTime: '24:00' }, { color: 'red' }, { category: 'other' },
    { room: 'a'.repeat(41) }, { teacher: 12 }, { code: 'a'.repeat(21) }, { notes: 'a'.repeat(2001) },
  ];
  for (const overrides of invalid) {
    await t.test(JSON.stringify(overrides).slice(0, 70), () => {
      const storage = memoryStorage();
      assert.throws(() => makeStore(storage).create(input(overrides)));
      assert.equal(storage.getItem(COURSE_STORAGE_KEY), null);
    });
  }
});

test('import rejects malformed JSON, unsupported versions, invalid IDs and duplicates', () => {
  const course = { ...input(), id: 'c1' };
  const invalid = [
    '{', 'null', snapshot([course], { schemaVersion: 3 }),
    snapshot([{ ...course, id: '<bad>' }]),
    snapshot([course, { ...course, day: 1 }]),
    snapshot([course, { ...course, id: 'c2' }]),
    snapshot([course], { updatedAt: 12 }),
    snapshot([{ ...course, period: 8 }], { schemaVersion: 1 }),
    snapshot([course, { ...course, id: 'c2', startTime: '12:09', endTime: '13:00' }]),
  ];
  for (const value of invalid) assert.throws(() => parseBackup(value));
});

test('bad import cannot replace an existing valid timetable', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  const course = store.create(input());
  const before = storage.getItem(COURSE_STORAGE_KEY);
  assert.throws(() => store.replace([{ ...course, day: 10 }]));
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), before);
  assert.deepEqual(store.getCourses(), [course]);
});

test('backup round trip preserves IDs and notes, including an empty timetable', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  store.create(input());
  store.create(input({ day: 5, name: '土曜演習' }));
  store.create(input({ day: 6, name: '日曜演習' }));
  assert.deepEqual(makeStore(storage).getCourses(), store.getCourses());
  const restored = makeStore();
  restored.replace(parseBackup(store.exportJSON()).courses);
  assert.deepEqual(restored.getCourses(), store.getCourses());
  restored.replace([]);
  assert.deepEqual(parseBackup(restored.exportJSON()).courses, []);
});

test('corrupt stored data is retained, exportable, and blocks ordinary writes', () => {
  const storage = memoryStorage();
  storage.setItem(COURSE_STORAGE_KEY, '{corrupt');
  const store = makeStore(storage);
  assert.equal(store.getStatus().issue.code, 'corrupt');
  assert.equal(store.exportJSON(), '{corrupt');
  assert.throws(() => store.create(input()), { code: 'corrupt' });
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), '{corrupt');
  store.replace([]);
  assert.equal(store.getStatus().issue, null);
  assert.deepEqual(makeStore(storage).getCourses(), []);
});

test('quota failures keep both the previous state and saved data intact', () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  const course = store.create(input());
  const before = storage.getItem(COURSE_STORAGE_KEY);
  storage.setItem = () => { throw new Error('quota exceeded'); };
  assert.throws(() => store.update(course.id, input({ name: '更新' }), course), { code: 'storage' });
  assert.deepEqual(store.getCourses(), [course]);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), before);
  assert.throws(() => store.remove(course.id, course), { code: 'storage' });
  assert.deepEqual(store.getCourses(), [course]);
});

test('blocked browser storage reports an issue rather than crashing startup', () => {
  const store = makeStore({ getItem() { throw new Error('denied'); } });
  assert.equal(store.getStatus().issue.code, 'unavailable');
  assert.throws(() => store.create(input()), { code: 'unavailable' });
  assert.throws(() => store.exportJSON(), { code: 'unavailable' });
});

test('a stale tab cannot overwrite courses saved in a different tab', () => {
  const storage = memoryStorage();
  const first = makeStore(storage);
  const second = createCourseStore(storage, { makeId: () => 'other-tab', now: () => timestamp });
  first.create(input());
  assert.throws(() => second.create(input({ day: 2 })), { code: 'stale' });
  assert.equal(second.getCourses().length, 1);
  second.create(input({ day: 2 }));
  assert.equal(makeStore(storage).getCourses().length, 2);
});

test('an old edit cannot overwrite a course that another tab changed', () => {
  const storage = memoryStorage();
  const first = makeStore(storage);
  const original = first.create(input());
  const second = makeStore(storage);
  first.update(original.id, input({ name: '新しい授業名' }), original);
  assert.throws(() => second.update(original.id, input({ name: '古い編集' }), original), { code: 'stale' });
  assert.throws(() => second.update(original.id, input(), original), { code: 'stale' });
  assert.equal(makeStore(storage).getCourses()[0].name, '新しい授業名');
});

test('getCourses returns detached snapshots for collaborators', () => {
  const store = makeStore();
  store.create(input());
  store.getCourses()[0].name = '外部の変更';
  assert.equal(store.getCourses()[0].name, 'ネットワーク演習');
});

test('summary follows additions and deletions, and empty data is valid', () => {
  assert.deepEqual(getTimetableStats([]), { count: 0, minutes: 0 });
  const store = makeStore();
  store.replace(demoCourses);
  assert.deepEqual(getTimetableStats(store.getCourses()), { count: 10, minutes: 900 });
  store.remove('c1');
  assert.deepEqual(getTimetableStats(store.getCourses()), { count: 9, minutes: 810 });
});

test('HTML-like user input is stored as text and safely escaped for rendering', () => {
  const name = '<b>授業 & "演習"</b>';
  const course = validateCourse({ ...input({ name }), id: 'safe-id' });
  assert.equal(course.name, name);
  assert.equal(escapeHtml(course.name), '&lt;b&gt;授業 &amp; &quot;演習&quot;&lt;/b&gt;');
});

test('legacy stored courses and backups retain IDs and exact original times', () => {
  const storage = memoryStorage();
  const { startTime, endTime, ...course } = input({ id: 'linked-course' });
  const legacy = snapshot([{ ...course, period: 1 }], { schemaVersion: 1 });
  storage.setItem(COURSE_STORAGE_KEY, legacy);
  const store = makeStore(storage);
  const [restored] = store.getCourses();
  assert.equal(restored.id, 'linked-course');
  assert.equal(restored.startTime, startTime);
  assert.equal(restored.endTime, endTime);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), legacy);
  assert.deepEqual(parseBackup(legacy).courses, [restored]);
  store.update(restored.id, { ...restored, startTime: '10:41', endTime: '11:17' }, restored);
  const saved = JSON.parse(storage.getItem(COURSE_STORAGE_KEY));
  assert.equal(saved.schemaVersion, 2);
  assert.equal(saved.courses[0].id, restored.id);
  assert.equal(saved.courses[0].period, undefined);
  assert.equal(getTimetableStats(makeStore(storage).getCourses()).minutes, 36);
});
