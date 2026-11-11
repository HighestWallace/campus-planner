import { weekdays, courseColors, courseCategories } from '../data/timetable.js';
import { clockMinutes, formatTimeRange, isTimeRange, timesOverlap } from './local-time.js';

// メンバーBの課題・Todo用ストレージとは分離します。
export const COURSE_STORAGE_KEY = 'campus-planner.courses.v1';
export const SCHEMA_VERSION = 2;

// バージョン1の保存データとバックアップを読み込むための対応表。
const legacyPeriods = [
  ['09:00', '10:30'], ['10:40', '12:10'], ['13:00', '14:30'],
  ['14:40', '16:10'], ['16:20', '17:50'],
];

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
  if (!isTimeRange(input)) throw new CourseError('開始・終了時刻を分単位で入力し、終了を開始より後にしてください。');
  if (!courseColors.includes(input.color)) throw new CourseError('表示カラーを選択してください。');
  if (!courseCategories.includes(input.category)) throw new CourseError('科目区分を選択してください。');
  return {
    id: input.id,
    name: text(input.name, '授業名', 60, true),
    day: input.day,
    startTime: input.startTime,
    endTime: input.endTime,
    room: text(input.room, '教室', 40),
    teacher: text(input.teacher, '担当教員', 40),
    color: input.color,
    category: input.category,
    code: text(input.code, '授業コード', 20),
    notes: text(input.notes, 'メモ', 2000),
  };
}

export function findConflict(courses, candidate) {
  if (!isTimeRange(candidate)) return undefined;
  return courses.find((course) => course.id !== candidate.id && course.day === candidate.day && timesOverlap(course, candidate));
}

export function conflictMessage(course) {
  return `${weekdays[course.day]}曜日の「${course.name}」（${formatTimeRange(course)}）と重なっています。`;
}

function validateCourses(input) {
  if (!Array.isArray(input)) throw new CourseError('時間割の授業データの形式が正しくありません。');
  const courses = input.map(validateCourse);
  const ids = new Set();
  const sorted = [...courses].sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime));
  for (const [index, course] of sorted.entries()) {
    if (ids.has(course.id)) throw new CourseError('授業IDが重複しています。');
    const previous = sorted[index - 1];
    if (previous?.day === course.day && timesOverlap(previous, course)) throw new CourseError('開始・終了時刻が重なる授業が含まれています。');
    ids.add(course.id);
  }
  return courses;
}

export function parseBackup(serialized) {
  let data;
  try { data = JSON.parse(serialized); } catch { throw new CourseError('JSONファイルを読み込めません。ファイルの内容を確認してください。'); }
  if (!data || ![1, SCHEMA_VERSION].includes(data.schemaVersion)) throw new CourseError('この時間割データのバージョンには対応していません。');
  const input = data.schemaVersion === 1 && Array.isArray(data.courses) ? data.courses.map((course) => {
    const range = Number.isInteger(course?.period) ? legacyPeriods[course.period] : undefined;
    if (!range) throw new CourseError('旧形式の授業時刻を読み込めません。');
    const [startTime, endTime] = range;
    return { ...course, startTime, endTime };
  }) : data.courses;
  const courses = validateCourses(input);
  if (data.updatedAt != null && (typeof data.updatedAt !== 'string' || !Number.isFinite(Date.parse(data.updatedAt)))) throw new CourseError('保存日時の形式が正しくありません。');
  return { schemaVersion: SCHEMA_VERSION, courses, updatedAt: data.updatedAt || null };
}

export function getTimetableStats(courses) {
  const minutes = courses.reduce((sum, course) => sum + clockMinutes(course.endTime) - clockMinutes(course.startTime), 0);
  return { count: courses.length, minutes };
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
