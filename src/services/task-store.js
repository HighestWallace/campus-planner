import { isClockTime } from './local-time.js';

// 課題・Todoのデータ層（メンバーB）。授業データ（campus-planner.courses.v1）には書き込みません。
export const TASK_STORAGE_KEY = 'campus-planner.tasks.v1';
// v2 でサブタスク（subtasks）を追加しました。v1 のデータは subtasks: [] として読み込みます。
export const TASK_SCHEMA_VERSION = 2;
export const MAX_TASKS = 500;
export const MAX_SUBTASKS = 20;
export const MAX_SUBTASK_MINUTES = 1440;
export const taskPriorities = ['high', 'normal', 'low'];
export const priorityLabels = { high: '高', normal: '中', low: '低' };
export const SOON_DAYS = 3;

// 書き出し可能な最大データ量から導いた、読み込みファイルの上限。
// 文字列項目（課題名80・授業名60・メモ2000字・サブタスク名80字×20件）は JSON で1文字最大6バイト（\uXXXX）になり得るため、
// 1件あたり「文字数×6＋ID・日時・キー名・インデント用の余裕（サブタスク1件ごとにも加算）」で見積もります。
const MAX_TEXT_CHARS_PER_TASK = 80 + 60 + 2000 + 80 * MAX_SUBTASKS;
const MAX_BYTES_PER_TASK = MAX_TEXT_CHARS_PER_TASK * 6 + 1024 + 256 * MAX_SUBTASKS;
export const MAX_TASK_BACKUP_BYTES = MAX_TASKS * MAX_BYTES_PER_TASK + 1024;

export function assertTaskBackupSize(bytes) {
  if (bytes > MAX_TASK_BACKUP_BYTES) {
    throw new TaskError(`ファイルが大きすぎます。${Math.floor(MAX_TASK_BACKUP_BYTES / 1024 / 1024)}MB以下の課題バックアップを選択してください。`);
  }
}

export class TaskError extends Error {
  constructor(message, code = 'validation') {
    super(message);
    this.name = 'TaskError';
    this.code = code;
  }
}

function text(value, label, maxLength, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw new TaskError(`${label}の形式が正しくありません。`);
  const result = value.trim();
  if (required && !result) throw new TaskError(`${label}を入力してください。`);
  if (result.length > maxLength) throw new TaskError(`${label}は${maxLength}文字以内で入力してください。`);
  return result;
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

function timestamp(value, label) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new TaskError(`${label}の形式が正しくありません。`);
  return value;
}

const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;

/** サブタスク：{ id, title（80字以内）, minutes（1〜1440分の整数、未設定はnull）, done } */
export function validateSubtask(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TaskError('サブタスクの形式が正しくありません。');
  if (typeof input.id !== 'string' || !idPattern.test(input.id)) throw new TaskError('サブタスクIDの形式が正しくありません。');
  const minutes = input.minutes == null ? null : input.minutes;
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_SUBTASK_MINUTES)) {
    throw new TaskError(`サブタスクの目安時間は1〜${MAX_SUBTASK_MINUTES}分の整数で入力してください。`);
  }
  if (input.done != null && typeof input.done !== 'boolean') throw new TaskError('サブタスクの完了状態の形式が正しくありません。');
  return { id: input.id, title: text(input.title, 'サブタスク名', 80, true), minutes, done: Boolean(input.done) };
}

function validateSubtasks(input) {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > MAX_SUBTASKS) throw new TaskError(`サブタスクは${MAX_SUBTASKS}件まで登録できます。`);
  const subtasks = input.map(validateSubtask);
  if (new Set(subtasks.map((item) => item.id)).size !== subtasks.length) throw new TaskError('サブタスクIDが重複しています。');
  return subtasks;
}

/** サブタスクの件数・完了数・目安時間の合計（分）。 */
export function subtaskSummary(task) {
  const subtasks = task.subtasks ?? [];
  const sum = (items) => items.reduce((total, item) => total + (item.minutes ?? 0), 0);
  return {
    total: subtasks.length,
    done: subtasks.filter((item) => item.done).length,
    minutes: sum(subtasks),
    remainingMinutes: sum(subtasks.filter((item) => !item.done)),
  };
}

export function validateTask(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TaskError('課題データの形式が正しくありません。');
  if (typeof input.id !== 'string' || !idPattern.test(input.id)) throw new TaskError('課題IDの形式が正しくありません。');
  const courseId = input.courseId == null ? '' : input.courseId;
  if (typeof courseId !== 'string' || (courseId && !idPattern.test(courseId))) throw new TaskError('関連する授業の形式が正しくありません。');
  const dueDate = input.dueDate == null ? '' : input.dueDate;
  if (typeof dueDate !== 'string' || (dueDate && !validDate(dueDate))) throw new TaskError('締切日の形式が正しくありません。');
  const dueTime = input.dueTime == null ? '' : input.dueTime;
  if (typeof dueTime !== 'string' || (dueTime && !isClockTime(dueTime))) throw new TaskError('締切時刻の形式が正しくありません。');
  if (dueTime && !dueDate) throw new TaskError('締切時刻を設定する場合は締切日も入力してください。');
  const priority = input.priority == null ? 'normal' : input.priority;
  if (!taskPriorities.includes(priority)) throw new TaskError('優先度を選択してください。');
  if (input.completed != null && typeof input.completed !== 'boolean') throw new TaskError('完了状態の形式が正しくありません。');
  const completed = Boolean(input.completed);
  return {
    id: input.id,
    title: text(input.title, '課題名', 80, true),
    courseId,
    // 授業が削除された後も、どの授業の課題だったか表示できるよう名前を控えておきます。
    courseName: courseId ? text(input.courseName, '授業名', 60) : '',
    dueDate,
    dueTime,
    priority,
    notes: text(input.notes, 'メモ', 2000),
    subtasks: validateSubtasks(input.subtasks),
    completed,
    completedAt: completed ? timestamp(input.completedAt, '完了日時') : null,
    createdAt: timestamp(input.createdAt, '作成日時'),
  };
}

function validateTasks(input) {
  if (!Array.isArray(input) || input.length > MAX_TASKS) throw new TaskError(`課題は${MAX_TASKS}件まで登録できます。`);
  const tasks = input.map(validateTask);
  const ids = new Set();
  for (const task of tasks) {
    if (ids.has(task.id)) throw new TaskError('課題IDが重複しています。');
    ids.add(task.id);
  }
  return tasks;
}

export function parseTaskBackup(serialized) {
  let data;
  try { data = JSON.parse(serialized); } catch { throw new TaskError('JSONファイルを読み込めません。ファイルの内容を確認してください。'); }
  if (!data || ![1, TASK_SCHEMA_VERSION].includes(data.schemaVersion) || data.kind !== 'tasks') throw new TaskError('課題・Todoのバックアップファイルではないか、対応していないバージョンです。');
  const tasks = validateTasks(data.tasks);
  if (data.updatedAt != null && (typeof data.updatedAt !== 'string' || !Number.isFinite(Date.parse(data.updatedAt)))) throw new TaskError('保存日時の形式が正しくありません。');
  return { schemaVersion: TASK_SCHEMA_VERSION, kind: 'tasks', tasks, updatedAt: data.updatedAt || null };
}

/** 締切の瞬間（ローカル時刻）。時刻未設定の場合はその日の終わり。締切なしはnull。 */
export function dueAt(task) {
  if (!task.dueDate) return null;
  const [y, m, d] = task.dueDate.split('-').map(Number);
  const [hh, mm] = task.dueTime ? task.dueTime.split(':').map(Number) : [23, 59];
  return new Date(y, m - 1, d, hh, mm, task.dueTime ? 0 : 59, task.dueTime ? 0 : 999);
}

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** 'overdue' | 'today' | 'soon' | 'later' | 'none' | 'done' */
export function dueStatus(task, now = new Date()) {
  if (task.completed) return 'done';
  const due = dueAt(task);
  if (!due) return 'none';
  if (due < now) return 'overdue';
  const days = Math.round((startOfDay(due) - startOfDay(now)) / 86400000);
  if (days === 0) return 'today';
  if (days <= SOON_DAYS) return 'soon';
  return 'later';
}

/** 未完了 → 締切が近い順 → 締切なし → 優先度 → 作成順。完了済みは最近完了した順で最後に。 */
export function sortTasks(tasks) {
  const rank = { high: 0, normal: 1, low: 2 };
  return [...tasks].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (a.completed) return (b.completedAt || '').localeCompare(a.completedAt || '');
    const da = dueAt(a); const db = dueAt(b);
    if (da && db && da - db) return da - db;
    if (!da !== !db) return da ? -1 : 1;
    if (rank[a.priority] !== rank[b.priority]) return rank[a.priority] - rank[b.priority];
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });
}

/**
 * 課題が関連する、今の時間割の授業を返します（保存データは変更しません）。
 * 1. courseId の授業がまだあればそれを返します。
 * 2. なければ courseName の控えで同じ名前の科目を探し、どれか1コマでも残っていれば
 *    その科目の最初のコマ（曜日・開始時刻順）を返します（同じ科目の別のコマを消しただけの場合など）。
 * 3. 科目ごと時間割から消えていれば null（「授業削除済み」）。
 */
export function resolveTaskCourse(task, courses) {
  if (!task.courseId) return null;
  const exact = courses.find((course) => course.id === task.courseId);
  if (exact || !task.courseName) return exact ?? null;
  return courses.filter((course) => course.name === task.courseName)
    .sort((a, b) => a.day - b.day || String(a.startTime).localeCompare(String(b.startTime)))[0] ?? null;
}

/**
 * status: all | open | done | overdue
 * course: all | none（授業に関係しないTodo） | missing（科目ごと削除済み） | 授業ID
 * courses を渡すと、missing は resolveTaskCourse で判定します（courseIds は以前の呼び出し方との互換用）。
 */
export function filterTasks(tasks, { status = 'all', course = 'all', courses = null, courseIds = null, now = new Date() } = {}) {
  return tasks.filter((task) => {
    if (status === 'open' && task.completed) return false;
    if (status === 'done' && !task.completed) return false;
    if (status === 'overdue' && dueStatus(task, now) !== 'overdue') return false;
    if (course === 'none') return !task.courseId;
    if (course === 'missing') {
      if (!task.courseId) return false;
      if (courses) return !resolveTaskCourse(task, courses);
      return Boolean(courseIds && !courseIds.has(task.courseId));
    }
    if (course !== 'all') return (courses ? resolveTaskCourse(task, courses)?.id : task.courseId) === course;
    return true;
  });
}

export function getTaskStats(tasks, now = new Date()) {
  const stats = { total: tasks.length, open: 0, done: 0, overdue: 0, dueSoon: 0 };
  for (const task of tasks) {
    const status = dueStatus(task, now);
    if (task.completed) stats.done += 1; else stats.open += 1;
    if (status === 'overdue') stats.overdue += 1;
    if (status === 'today' || status === 'soon') stats.dueSoon += 1;
  }
  return stats;
}

export function createTaskStore(storage, { makeId = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
  let tasks = [];
  let updatedAt = null;
  let loadedRaw = null;
  let issue = null;

  function reload() {
    try {
      loadedRaw = storage.getItem(TASK_STORAGE_KEY);
    } catch {
      issue = { code: 'unavailable', message: 'ブラウザの保存領域を利用できません。ブラウザの設定を確認してから再読み込みしてください。' };
      return;
    }
    try {
      const data = loadedRaw === null ? { tasks: [], updatedAt: null } : parseTaskBackup(loadedRaw);
      tasks = data.tasks;
      updatedAt = data.updatedAt;
      issue = null;
    } catch {
      // 破損データを空で上書きしないよう、書き込みを停止します。
      issue = { code: 'corrupt', message: '保存済みの課題・Todoを読み込めません。元データは保持しています。設定から元データをバックアップし、正しいファイルを読み込むか課題を初期化してください。' };
      tasks = [];
      updatedAt = null;
    }
  }

  function persist(next, { recover = false } = {}) {
    if (issue && !recover) throw new TaskError(issue.message, issue.code);
    const validated = validateTasks(next);
    let actual;
    try { actual = storage.getItem(TASK_STORAGE_KEY); } catch { throw new TaskError('保存領域にアクセスできません。入力内容を残しています。', 'storage'); }
    if (actual !== loadedRaw) {
      reload();
      throw new TaskError('別のタブで課題が変更されました。最新の内容を確認してから、もう一度操作してください。', 'stale');
    }
    const nextUpdatedAt = now();
    const serialized = JSON.stringify({ schemaVersion: TASK_SCHEMA_VERSION, kind: 'tasks', tasks: validated, updatedAt: nextUpdatedAt });
    try { storage.setItem(TASK_STORAGE_KEY, serialized); } catch { throw new TaskError('課題を保存できませんでした。保存領域の空き容量やブラウザの設定を確認してください。入力内容は残っています。', 'storage'); }
    tasks = validated;
    updatedAt = nextUpdatedAt;
    loadedRaw = serialized;
    issue = null;
  }

  function assertOriginal(id, original) {
    const task = tasks.find((item) => item.id === id);
    if (!task || (original && JSON.stringify(task) !== JSON.stringify(original))) throw new TaskError('この課題は別のタブで変更・削除されました。画面を閉じ、最新の課題を開き直してください。', 'stale');
    return task;
  }

  // 画面で追加したID未設定のサブタスクには、保存時にIDを付けます。
  const withSubtaskIds = (input) => (Array.isArray(input.subtasks)
    ? { ...input, subtasks: input.subtasks.map((item) => (item && typeof item === 'object' && !Array.isArray(item) && item.id == null ? { ...item, id: makeId() } : item)) }
    : input);

  reload();
  return {
    getTasks: () => tasks.map((task) => ({ ...task })),
    getStatus: () => ({ updatedAt, issue: issue && { ...issue } }),
    reload,
    create(input) {
      const completed = Boolean(input.completed);
      const task = validateTask({ ...withSubtaskIds(input), id: makeId(), createdAt: now(), completed, completedAt: completed ? now() : null });
      persist([...tasks, task]);
      return { ...task };
    },
    update(id, input, original) {
      const current = assertOriginal(id, original);
      const completed = input.completed == null ? current.completed : Boolean(input.completed);
      const completedAt = completed ? (current.completed ? current.completedAt : now()) : null;
      const task = validateTask({ ...withSubtaskIds(input), id, createdAt: current.createdAt, completed, completedAt });
      persist(tasks.map((item) => item.id === id ? task : item));
      return { ...task };
    },
    setCompleted(id, completed, original) {
      const current = assertOriginal(id, original);
      return this.update(id, { ...current, completed }, original);
    },
    remove(id, original) {
      assertOriginal(id, original);
      persist(tasks.filter((task) => task.id !== id));
    },
    removeCompleted() {
      const remaining = tasks.filter((task) => !task.completed);
      const removed = tasks.length - remaining.length;
      if (removed) persist(remaining);
      return removed;
    },
    replace(next) { persist(next, { recover: true }); },
    exportJSON() {
      if (issue?.code === 'corrupt') return loadedRaw;
      if (issue) throw new TaskError(issue.message, issue.code);
      return JSON.stringify({ schemaVersion: TASK_SCHEMA_VERSION, kind: 'tasks', tasks, updatedAt }, null, 2);
    },
  };
}
