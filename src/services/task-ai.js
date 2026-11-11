// 課題・Todo の AI 機能（メンバーB）。DeepSeek への入力の組み立てと、返ってきた JSON の検証を行います。
// 通信は api.js の requestDeepSeekJSON が担当し、ここはブラウザに依存しない純粋な関数だけを置きます。
import { isClockTime, localDate } from './local-time.js';
import { taskPriorities, MAX_SUBTASKS, MAX_SUBTASK_MINUTES } from './task-store.js';

export const EXTRACT_TEXT_MAX = 500;
export const DECOMPOSE_MAX = 10;
const jsWeekdays = ['日', '月', '火', '水', '木', '金', '土'];

/** 確認が必要な項目として扱えるフィールドと、その表示名。 */
export const extractFieldLabels = {
  title: '課題名',
  courseId: '関連する授業',
  dueDate: '締切日',
  dueTime: '締切時刻',
  priority: '優先度',
  notes: 'メモ',
};

const clean = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

/** 「金曜日まで」「来週の月曜」を AI が日付に直しやすいよう、今日から3週間分の日付と曜日を渡します。 */
export function calendarFrom(now = new Date(), days = 21) {
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    return { date: localDate(date), weekday: jsWeekdays[date.getDay()] };
  });
}

/**
 * extractTask に渡す入力。
 * courseGroups: [{ id, name, slots: [{ day, startTime, endTime }] }]（同じ科目の複数コマは1件にまとめたもの）
 */
export function buildExtractInput(text, courseGroups, now = new Date()) {
  return {
    text: String(text).trim().slice(0, EXTRACT_TEXT_MAX),
    today: localDate(now),
    calendar: calendarFrom(now),
    courses: courseGroups.map(({ id, name, slots }) => ({ id, name, slots })),
  };
}

/**
 * AI の抽出結果を、課題ダイアログに入れられる値と「確認が必要な項目」に整えます。
 * 形式が崩れた値は捨て、その項目を確認対象にします。AI の結果だけで保存はしません。
 */
export function normalizeExtraction(result, { text, courseIds, today }) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('DeepSeekの読み取り結果の形式が正しくありません。再試行してください。');
  }
  const uncertain = new Map();
  const flag = (field, reason) => { if (!uncertain.has(field)) uncertain.set(field, reason); };
  // アプリ側で見つけた問題は、AI の説明より優先して表示します。
  const must = (field, reason) => uncertain.set(field, reason);

  // AI 自身が「はっきりしない」と答えた項目。
  for (const item of Array.isArray(result.uncertain) ? result.uncertain.slice(0, 10) : []) {
    if (item && Object.hasOwn(extractFieldLabels, item.field)) flag(item.field, clean(item.reason, 80) || '文章から確定できませんでした。');
  }

  let title = clean(result.title, 80);
  if (!title) {
    title = clean(text, 80);
    must('title', '課題名を読み取れなかったため、入力した文章を入れています。');
  }

  let courseId = typeof result.courseId === 'string' ? result.courseId : '';
  if (courseId && !courseIds.includes(courseId)) {
    courseId = '';
    must('courseId', '時間割にない授業が返されたため、選択していません。');
  }

  let dueDate = typeof result.dueDate === 'string' ? result.dueDate : '';
  if (dueDate && !validDate(dueDate)) {
    dueDate = '';
    must('dueDate', '締切日の形式を読み取れませんでした。');
  }
  if (dueDate && dueDate < today) must('dueDate', '締切日が今日より前になっています。日付を確認してください。');

  let dueTime = typeof result.dueTime === 'string' ? result.dueTime : '';
  if (dueTime && !isClockTime(dueTime)) {
    dueTime = '';
    must('dueTime', '締切時刻の形式を読み取れませんでした。');
  }
  if (dueTime && !dueDate) {
    dueTime = '';
    must('dueDate', '締切時刻はありますが、締切日が分かりませんでした。');
  }

  const priority = taskPriorities.includes(result.priority) ? result.priority : 'normal';
  const notes = typeof result.notes === 'string' ? result.notes.trim().slice(0, 2000) : '';

  return {
    values: { title, courseId, dueDate, dueTime, priority, notes },
    uncertain: [...uncertain].map(([field, reason]) => ({ field, label: extractFieldLabels[field], reason })),
  };
}

/** decomposeTask に渡す入力。 */
export function buildDecomposeInput(task, existing = [], now = new Date()) {
  return {
    title: String(task.title ?? '').trim().slice(0, 80),
    courseName: String(task.courseName ?? '').slice(0, 60),
    dueDate: task.dueDate || '',
    dueTime: task.dueTime || '',
    notes: String(task.notes ?? '').slice(0, 2000),
    today: localDate(now),
    existing: existing.map((item) => item.title).filter(Boolean).slice(0, MAX_SUBTASKS),
  };
}

/**
 * AI が提案したサブタスクを整えます。既存と同じ名前の作業は除き、
 * 追加後の合計が上限（20件）を超えないよう件数を絞ります。
 */
export function normalizeSubtasks(result, existing = []) {
  if (!result || typeof result !== 'object' || !Array.isArray(result.subtasks)) {
    throw new Error('DeepSeekの分解結果の形式が正しくありません。再試行してください。');
  }
  const seen = new Set(existing.map((item) => clean(item.title, 80)));
  const room = Math.max(0, Math.min(DECOMPOSE_MAX, MAX_SUBTASKS - existing.length));
  const subtasks = [];
  for (const item of result.subtasks) {
    if (subtasks.length >= room) break;
    const title = clean(item?.title, 80);
    if (!title || seen.has(title)) continue;
    seen.add(title);
    const raw = Number(item.minutes);
    const minutes = Number.isFinite(raw) && raw > 0 ? Math.min(MAX_SUBTASK_MINUTES, Math.max(1, Math.round(raw))) : null;
    subtasks.push({ title, minutes, done: false });
  }
  if (!subtasks.length) {
    throw new Error(room ? 'DeepSeekから新しいサブタスクを取得できませんでした。課題名やメモを具体的にして再試行してください。' : `サブタスクは${MAX_SUBTASKS}件まで登録できます。`);
  }
  return subtasks;
}

/** 90 → 「1時間30分」 */
export function formatMinutes(total) {
  if (!total) return '0分';
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${hours ? `${hours}時間` : ''}${minutes ? `${minutes}分` : ''}`;
}
