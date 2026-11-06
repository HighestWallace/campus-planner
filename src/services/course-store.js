import { periods, weekdays, courseColors, courseCategories } from '../data/timetable.js';

// メンバーBの課題・Todo用ストレージとは分離します。
export const COURSE_STORAGE_KEY = 'campus-planner.courses.v1';
export const SCHEMA_VERSION = 1;

export class CourseError extends Error {
  constructor(message, code = 'validation') {
    super(message);
    this.name = 'CourseError';
    this.code = code;
  }
}

function text(value, label, maxLength, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw new CourseError(`${label}の形式が正しくありません。`);
  const result = value.trim();
  if (required && !result) throw new CourseError(`${label}を入力してください。`);
  if (result.length > maxLength) throw new CourseError(`${label}は${maxLength}文字以内で入力してください。`);
  return result;
}

export function validateCourse(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CourseError('授業データの形式が正しくありません。');
  if (typeof input.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(input.id)) throw new CourseError('授業IDの形式が正しくありません。');
  if (!Number.isInteger(input.day) || input.day < 0 || input.day >= weekdays.length) throw new CourseError('曜日を選択してください。');
  if (!Number.isInteger(input.period) || input.period < 0 || input.period >= periods.length) throw new CourseError('時限を選択してください。');
  if (!courseColors.includes(input.color)) throw new CourseError('表示カラーを選択してください。');
  if (!courseCategories.includes(input.category)) throw new CourseError('科目区分を選択してください。');
  return {
    id: input.id,
    name: text(input.name, '授業名', 60, true),
    day: input.day,
    period: input.period,
    room: text(input.room, '教室', 40),
    teacher: text(input.teacher, '担当教員', 40),
    color: input.color,
    category: input.category,
    code: text(input.code, '授業コード', 20),
    notes: text(input.notes, 'メモ', 2000),
  };
}

export function findConflict(courses, candidate) {
  return courses.find((course) => course.id !== candidate.id && course.day === candidate.day && course.period === candidate.period);
}

export function conflictMessage(course) {
  return `${weekdays[course.day]}曜日・${course.period + 1}限には「${course.name}」が登録されています。別の曜日・時限を選択してください。`;
}

function validateCourses(input) {
  if (!Array.isArray(input) || input.length > weekdays.length * periods.length) throw new CourseError('時間割の授業数が正しくありません。');
  const courses = input.map(validateCourse);
  const ids = new Set();
  const slots = new Set();
  for (const course of courses) {
    if (ids.has(course.id)) throw new CourseError('授業IDが重複しています。');
    const slot = `${course.day}:${course.period}`;
    if (slots.has(slot)) throw new CourseError('同じ曜日・時限に複数の授業が含まれています。');
    ids.add(course.id);
    slots.add(slot);
  }
  return courses;
}

export function parseBackup(serialized) {
  let data;
  try { data = JSON.parse(serialized); } catch { throw new CourseError('JSONファイルを読み込めません。ファイルの内容を確認してください。'); }
  if (!data || data.schemaVersion !== SCHEMA_VERSION) throw new CourseError('この時間割データのバージョンには対応していません。');
  const courses = validateCourses(data.courses);
  if (data.updatedAt != null && (typeof data.updatedAt !== 'string' || !Number.isFinite(Date.parse(data.updatedAt)))) throw new CourseError('保存日時の形式が正しくありません。');
  return { schemaVersion: SCHEMA_VERSION, courses, updatedAt: data.updatedAt || null };
}

export function getTimetableStats(courses) {
  const minutes = courses.reduce((sum, course) => {
    const period = periods[course.period];
    const toMinutes = (value) => { const [hours, minutes] = value.split(':').map(Number); return hours * 60 + minutes; };
    return sum + toMinutes(period.end) - toMinutes(period.start);
  }, 0);
  return { count: courses.length, hours: minutes / 60, freeSlots: weekdays.length * periods.length - courses.length };
}

export function createCourseStore(storage, { makeId = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
  let courses = [];
  let updatedAt = null;
  let loadedRaw = null;
  let issue = null;

  function reload() {
    try {
      loadedRaw = storage.getItem(COURSE_STORAGE_KEY);
    } catch {
      issue = { code: 'unavailable', message: 'ブラウザの保存領域を利用できません。ブラウザの設定を確認してから再読み込みしてください。' };
      return;
    }
    try {
      const data = loadedRaw === null ? { courses: [], updatedAt: null } : parseBackup(loadedRaw);
      courses = data.courses;
      updatedAt = data.updatedAt;
      issue = null;
    } catch {
      // 破損データを空の配列で上書きせず、書き込みを停止します。
      issue = { code: 'corrupt', message: '保存済みの時間割を読み込めません。元データは保持しています。設定から元データをバックアップし、正しいファイルを読み込むか時間割を初期化してください。' };
      courses = [];
      updatedAt = null;
    }
  }

  function persist(next, { recover = false } = {}) {
    if (issue && !recover) throw new CourseError(issue.message, issue.code);
    const validated = validateCourses(next);
    let actual;
    try { actual = storage.getItem(COURSE_STORAGE_KEY); } catch { throw new CourseError('保存領域にアクセスできません。入力内容を残しています。', 'storage'); }
    if (actual !== loadedRaw) {
      reload();
      throw new CourseError('別のタブで時間割が変更されました。最新の内容を確認してから、もう一度操作してください。', 'stale');
    }
    const nextUpdatedAt = now();
    const serialized = JSON.stringify({ schemaVersion: SCHEMA_VERSION, courses: validated, updatedAt: nextUpdatedAt });
    try { storage.setItem(COURSE_STORAGE_KEY, serialized); } catch { throw new CourseError('時間割を保存できませんでした。保存領域の空き容量やブラウザの設定を確認してください。入力内容は残っています。', 'storage'); }
    courses = validated;
    updatedAt = nextUpdatedAt;
    loadedRaw = serialized;
    issue = null;
  }

  function assertOriginal(id, original) {
    const course = courses.find((item) => item.id === id);
    if (!course || (original && JSON.stringify(course) !== JSON.stringify(original))) throw new CourseError('この授業は別のタブで変更・削除されました。画面を閉じ、最新の授業を開き直してください。', 'stale');
    return course;
  }

  reload();
  return {
    getCourses: () => courses.map((course) => ({ ...course })),
    getStatus: () => ({ updatedAt, issue: issue && { ...issue } }),
    reload,
    create(input) {
      const course = validateCourse({ ...input, id: makeId() });
      const conflict = findConflict(courses, course);
      if (conflict) throw new CourseError(conflictMessage(conflict), 'conflict');
      persist([...courses, course]);
      return { ...course };
    },
    update(id, input, original) {
      assertOriginal(id, original);
      const course = validateCourse({ ...input, id });
      const conflict = findConflict(courses, course);
      if (conflict) throw new CourseError(conflictMessage(conflict), 'conflict');
      persist(courses.map((item) => item.id === id ? course : item));
      return { ...course };
    },
    remove(id, original) {
      assertOriginal(id, original);
      persist(courses.filter((course) => course.id !== id));
    },
    replace(next) { persist(next, { recover: true }); },
    exportJSON() {
      if (issue?.code === 'corrupt') return loadedRaw;
      if (issue) throw new CourseError(issue.message, issue.code);
      return JSON.stringify({ schemaVersion: SCHEMA_VERSION, courses, updatedAt }, null, 2);
    },
  };
}
