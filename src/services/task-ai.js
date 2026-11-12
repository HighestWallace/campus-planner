// 課題・Todo の AI 機能（メンバーB）。DeepSeek への入力の組み立てと、返ってきた JSON の検証を行います。
// 通信は api.js の requestDeepSeekJSON が担当し、ここはブラウザに依存しない純粋な関数だけを置きます。
import { isClockTime, localDate } from './local-time.js';
import { taskPriorities, MAX_SUBTASKS, MAX_SUBTASK_MINUTES } from './task-store.js';

export const EXTRACT_TEXT_MAX = 500;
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
    throw new Error('AIの読み取り結果の形式が正しくありません。再試行してください。');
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

/** decomposeTask に渡す入力。existing は今のサブタスク（名前・目安時間・完了状態）です。 */
export function buildDecomposeInput(task, existing = [], now = new Date()) {
  return {
    title: String(task.title ?? '').trim().slice(0, 80),
    courseName: String(task.courseName ?? '').slice(0, 60),
    dueDate: task.dueDate || '',
    dueTime: task.dueTime || '',
    notes: String(task.notes ?? '').slice(0, 2000),
    today: localDate(now),
    existing: existing.filter((item) => item.title).slice(0, MAX_SUBTASKS)
      .map(({ title, minutes, done }) => ({ title, minutes: minutes ?? null, done: Boolean(done) })),
  };
}

/**
 * 作業名の照合用キー。AI が全角・半角、空白、語尾の句読点だけを変えた場合も同じ作業とみなします。
 * 例：「資料を集める。」「資料を　集める」→ 同じキー
 */
export function subtaskKey(title) {
  return String(title ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/[。．.、,，!！?？・…]+$/u, '');
}

const toMinutes = (value) => {
  const raw = Number(value);
  return Number.isFinite(raw) && raw > 0 ? Math.min(MAX_SUBTASK_MINUTES, Math.max(1, Math.round(raw))) : null;
};

/**
 * 分け直した結果（AI が返す完全な一覧）で、今のサブタスクを置き換えます。
 * - 名前が一致した既存の作業：id・完了状態・利用者が入れた目安時間と元の名前を引き継ぎます。
 * - 結果に出てこなかった未完了の作業：外します。
 * - 結果に出てこなかった完了済みの作業：AI が言い換えても完了の記録が消えないよう、先頭に残します。
 * - 新しい作業：未完了として追加します。
 * 合計は20件まで。並び順は AI が返した順（残した完了済みの作業はその前）です。
 */
export function reconcileSubtasks(result, existing = []) {
  if (!result || typeof result !== 'object' || !Array.isArray(result.subtasks)) {
    throw new Error('AIの分解結果の形式が正しくありません。再試行してください。');
  }
  const unused = new Map();
  for (const item of existing) {
    const key = subtaskKey(item.title);
    if (key && !unused.has(key)) unused.set(key, item);
  }
  const proposed = [];
  const seen = new Set();
  for (const item of result.subtasks) {
    const title = clean(item?.title, 80);
    const key = subtaskKey(title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const previous = unused.get(key);
    if (previous) {
      unused.delete(key);
      proposed.push({ ...previous, minutes: previous.minutes ?? toMinutes(item.minutes), done: Boolean(previous.done), kept: true });
    } else {
      proposed.push({ title, minutes: toMinutes(item.minutes), done: false, kept: false });
    }
  }
  if (!proposed.length) {
    throw new Error('AIからサブタスクを取得できませんでした。課題名やメモを具体的にして再試行してください。');
  }
  const keptDone = [...unused.values()].filter((item) => item.done);
  const subtasks = [...keptDone, ...proposed].slice(0, MAX_SUBTASKS);
  const removed = [...unused.values()].filter((item) => !item.done);
  return {
    subtasks: subtasks.map(({ kept, ...item }) => item),
    kept: keptDone.length + subtasks.filter((item) => item.kept).length,
    added: subtasks.filter((item) => item.kept === false).length,
    removed: removed.length + proposed.filter((item) => item.kept && !subtasks.includes(item)).length,
  };
}

/** 90 → 「1時間30分」 */
export function formatMinutes(total) {
  if (!total) return '0分';
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${hours ? `${hours}時間` : ''}${minutes ? `${minutes}分` : ''}`;
}
