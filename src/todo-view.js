// 課題・Todo画面（メンバーB）。app.js から呼び出され、授業データは courseStore 経由で読むだけです。
import { icon } from './components/icons.js';
import { escapeHtml as html } from './components/html.js';
import { weekdays } from './data/timetable.js';
import { formatTimeRange } from './services/local-time.js';
import { TASK_STORAGE_KEY, MAX_SUBTASKS, MAX_SUBTASK_MINUTES, TaskError, priorityLabels, taskPriorities, dueAt, dueStatus, sortTasks, filterTasks, getTaskStats, parseTaskBackup, assertTaskBackupSize, subtaskSummary, resolveTaskCourse } from './services/task-store.js';
import { EXTRACT_TEXT_MAX, buildExtractInput, normalizeExtraction, buildDecomposeInput, reconcileSubtasks, formatMinutes } from './services/task-ai.js';
import { taskStore } from './services/tasks.js';
import { api } from './services/api.js';

const filters = { status: 'open', course: 'all' };
let editingTask = null;
let externalChange = false;
let pendingTaskSync = false;
// AI 呼び出し中の状態。ダイアログを開き直したら古い結果を捨てるため、分解は番号で区別します。
let extracting = false;
let decomposeRun = 0;
let openedFromExtraction = false;
let undoSubtasks = null; // 直前の「AIで分解」の前の一覧（元に戻す用）
let ctx = { notify: () => {}, rerender: () => {}, renderContent: () => {}, confirmDataChange: () => {}, getCourses: () => [] };

export function initTodo(context) {
  ctx = { ...ctx, ...context };
  // サブタスク名で Enter を押しても課題を保存せず、次の行へ進みます（日本語入力の変換確定は除きます）。
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || !event.target.matches?.('.subtask-title')) return;
    event.preventDefault();
    const next = event.target.closest('.subtask-row').nextElementSibling;
    if (next) next.querySelector('.subtask-title').focus();
    else document.querySelector('[data-action="add-subtask"]')?.click();
  });
}

// 再描画で消えないよう保持する、未送信の入力欄。
const DRAFT_FIELDS = ['quick-title', 'quick-due', 'extract-text'];

/** render() の前後で未送信の入力内容とカーソル位置を保ちます。 */
export function preserveTodoDrafts(render) {
  const drafts = new Map();
  for (const id of DRAFT_FIELDS) {
    const element = document.getElementById(id);
    if (element?.value) drafts.set(id, element.value);
  }
  const active = document.activeElement;
  const focus = DRAFT_FIELDS.includes(active?.id) ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;
  render();
  for (const [id, value] of drafts) {
    const element = document.getElementById(id);
    if (element && !element.value) element.value = value;
  }
  if (focus) {
    const element = document.getElementById(focus.id);
    element?.focus({ preventScroll: true });
    // date入力はカーソル位置を持たないため、文字入力欄だけ復元します。
    try { if (focus.start != null) element?.setSelectionRange(focus.start, focus.end); } catch { /* ignore */ }
  }
}

const jsWeekdays = ['日', '月', '火', '水', '木', '金', '土'];
const pad = (n) => String(n).padStart(2, '0');
const localDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dateLabel = (date) => `${date.getMonth() + 1}/${date.getDate()}(${jsWeekdays[date.getDay()]})`;

function courseIndex() {
  const courses = ctx.getCourses();
  return { courses, byId: new Map(courses.map((course) => [course.id, course])) };
}

/** 同じ科目（授業名＋授業コード）の複数コマを1つの選択肢にまとめます。 */
function courseGroups(courses) {
  const groups = new Map();
  for (const course of [...courses].sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime))) {
    const key = `${course.name}\u0000${course.code}`;
    if (!groups.has(key)) groups.set(key, { name: course.name, code: course.code, color: course.color, ids: [], slots: [], times: [] });
    const group = groups.get(key);
    group.ids.push(course.id);
    group.slots.push(`${weekdays[course.day]} ${formatTimeRange(course)}`);
    group.times.push({ day: course.day, startTime: course.startTime, endTime: course.endTime });
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

function courseLabel(task, byId) {
  if (!task.courseId) return null;
  // 関連したコマが消えても、同じ名前の科目が残っていれば通常どおり表示します。
  const course = byId.get(task.courseId) ?? resolveTaskCourse(task, [...byId.values()]);
  if (course) return { name: course.name, color: course.color, missing: false };
  return { name: task.courseName || '不明な授業', color: 'missing', missing: true };
}

function dueText(task, now = new Date()) {
  const due = dueAt(task);
  if (!due) return '締切なし';
  const status = dueStatus(task, now);
  const time = task.dueTime ? ` ${task.dueTime}` : '';
  const days = Math.round((new Date(due.getFullYear(), due.getMonth(), due.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  if (status === 'overdue') return `期限切れ · ${dateLabel(due)}${time}`;
  if (status === 'today') return `今日${task.dueTime ? ` ${task.dueTime}まで` : 'まで'}`;
  if (status === 'done') return `${dateLabel(due)}${time}`;
  if (days === 1) return `明日 · ${dateLabel(due)}${time}`;
  return `あと${days}日 · ${dateLabel(due)}${time}`;
}

function issueBanner() {
  const issue = taskStore.getStatus().issue;
  if (!issue) return '';
  return `<div class="storage-banner" role="alert">${icon('info')}<p>${html(issue.message)}</p><button class="button secondary" data-action="retry-task-storage">再読み込み</button><button class="button secondary" data-view="settings">設定を開く</button></div>`;
}

// ---------- 課題・Todo画面 ----------

const groupMeta = [
  ['overdue', '期限切れ'],
  ['today', '今日まで'],
  ['soon', '3日以内'],
  ['later', 'それ以降'],
  ['none', '締切なし'],
  ['done', '完了済み'],
];

function taskItem(task, byId, now) {
  const course = courseLabel(task, byId);
  const status = dueStatus(task, now);
  return `<article class="task-item ${task.completed ? 'completed' : ''} due-${status}">
    <label class="task-check"><input type="checkbox" data-task-toggle="${task.id}" ${task.completed ? 'checked' : ''} ${taskStore.getStatus().issue ? 'disabled' : ''} aria-label="「${html(task.title)}」を${task.completed ? '未完了に戻す' : '完了にする'}"><span>${icon('check')}</span></label>
    <button class="task-body" data-task="${task.id}">
      <strong>${html(task.title)}</strong>
      <span class="task-meta">
        ${course ? `<span class="task-course ${course.missing ? 'missing' : course.color}">${html(course.name)}${course.missing ? '<small>（授業削除済み）</small>' : ''}</span>` : '<span class="task-course plain">Todo</span>'}
        <span class="task-due">${icon('clock')}${html(dueText(task, now))}</span>
        ${task.priority !== 'normal' ? `<span class="task-priority ${task.priority}">優先度 ${priorityLabels[task.priority]}</span>` : ''}
        ${subtaskChip(task)}
        ${task.notes ? `<span class="task-has-notes" title="メモあり">${icon('list')}</span>` : ''}
      </span>
    </button>
  </article>`;
}

function subtaskChip(task) {
  const summary = subtaskSummary(task);
  if (!summary.total) return '';
  const rest = summary.remainingMinutes ? ` · 残り約${formatMinutes(summary.remainingMinutes)}` : '';
  return `<span class="task-subtasks ${summary.done === summary.total ? 'all-done' : ''}" title="サブタスク ${summary.done}/${summary.total} 完了${rest}">${icon('check')}${summary.done}/${summary.total}${rest}</span>`;
}

function taskList(tasks, byId) {
  const now = new Date();
  if (!tasks.length) {
    const all = taskStore.getTasks().length;
    return `<div class="task-empty">${icon('check')}<strong>${all ? '条件に合う課題はありません' : 'まだ課題がありません'}</strong><p>${all ? '絞り込みを変更してください。' : '上の入力欄から、課題やTodoを追加しましょう。'}</p></div>`;
  }
  const grouped = new Map(groupMeta.map(([key]) => [key, []]));
  for (const task of sortTasks(tasks)) grouped.get(dueStatus(task, now)).push(task);
  return groupMeta.filter(([key]) => grouped.get(key).length).map(([key, label]) => `<section class="task-group group-${key}" aria-label="${label}"><h3>${label}<span>${grouped.get(key).length}</span></h3>${grouped.get(key).map((task) => taskItem(task, byId, now)).join('')}</section>`).join('');
}

/** 科目ごと削除された課題があるか。「削除済みの授業」選択肢の表示と絞り込みの有効性の両方に使います。 */
function hasMissingCourse(courses, tasks) {
  return tasks.some((task) => task.courseId && !resolveTaskCourse(task, courses));
}

function courseFilterOptions(courses, tasks) {
  const groups = courseGroups(courses);
  const hasMissing = hasMissingCourse(courses, tasks);
  const option = (value, label) => `<option value="${html(value)}" ${filters.course === value ? 'selected' : ''}>${html(label)}</option>`;
  // 同科目の複数コマはまとめて絞り込めるよう、IDをカンマで連結します。
  return [option('all', 'すべての授業'), option('none', '授業に関係しないTodo'), ...groups.map((group) => option(group.ids.join(','), group.name)), hasMissing ? option('missing', '削除済みの授業') : ''].join('');
}

function applyFilters(tasks, courses) {
  if (!['all', 'none', 'missing'].includes(filters.course)) {
    // 科目の選択肢（同じ科目のコマのIDをカンマで連結）。名前で科目に対応付けた課題も含めます。
    const ids = new Set(filters.course.split(','));
    return filterTasks(tasks, { status: filters.status }).filter((task) => ids.has(resolveTaskCourse(task, courses)?.id));
  }
  return filterTasks(tasks, { status: filters.status, course: filters.course, courses });
}

export function todoPage() {
  const { courses, byId } = courseIndex();
  const tasks = taskStore.getTasks();
  // 授業が削除・変更されて選択肢が消えた場合は、絞り込みを解除します。
  const validCourseFilters = new Set(['all', 'none', ...(hasMissingCourse(courses, tasks) ? ['missing'] : []), ...courseGroups(courses).map((group) => group.ids.join(','))]);
  if (!validCourseFilters.has(filters.course)) filters.course = 'all';
  const stats = getTaskStats(tasks);
  const disabled = taskStore.getStatus().issue ? 'disabled' : '';
  const tab = (value, label, count) => `<button class="task-tab ${filters.status === value ? 'active' : ''}" data-task-status="${value}" aria-pressed="${filters.status === value}">${label}${count != null ? `<span>${count}</span>` : ''}</button>`;
  return `${issueBanner()}${pageHeading()}
    <div class="dashboard-layout"><div class="dashboard-primary">
      <section class="overview-strip task-overview" aria-label="課題のサマリー">
        <div class="overview-item"><span class="stat-icon sage">${icon('todo')}</span><div><span class="stat-label">未完了</span><div class="stat-value">${stats.open} <span>件</span></div></div></div>
        <div class="overview-item"><span class="stat-icon rose">${icon('clock')}</span><div><span class="stat-label">期限切れ</span><div class="stat-value">${stats.overdue} <span>件</span></div></div></div>
        <div class="overview-item"><span class="stat-icon sand">${icon('calendar')}</span><div><span class="stat-label">3日以内</span><div class="stat-value">${stats.dueSoon} <span>件</span></div></div></div>
        <div class="overview-item"><span class="stat-icon blue">${icon('check')}</span><div><span class="stat-label">完了</span><div class="stat-value">${stats.done} <span>件</span></div></div></div>
      </section>
      <section class="panel task-panel" aria-labelledby="task-list-title">
        <div class="panel-heading"><div class="panel-title"><h2 id="task-list-title">課題・Todo一覧</h2><span class="subtle-tag">BY DEADLINE</span></div><label class="filter-select"><select id="task-course-filter" aria-label="授業で絞り込み">${courseFilterOptions(courses, tasks)}</select>${icon('down')}</label></div>
        <form id="quick-task-form" class="quick-task" autocomplete="off"><span class="quick-plus">${icon('plus')}</span><label class="sr-only" for="quick-title">課題名</label><input id="quick-title" name="title" maxlength="80" placeholder="課題・Todoを入力してEnter（例：レポート第3回）" ${disabled} required><label class="sr-only" for="quick-due">締切日</label><input id="quick-due" name="dueDate" type="date" ${disabled} title="締切日（任意）"><button class="button primary" type="submit" ${disabled}>追加</button></form>
        <div class="task-tabs" role="group" aria-label="完了状態で絞り込み">${tab('open', '未完了', stats.open)}${tab('overdue', '期限切れ', stats.overdue)}${tab('done', '完了', stats.done)}${tab('all', 'すべて', stats.total)}</div>
        <div class="task-list">${taskList(applyFilters(tasks, courses), byId)}</div>
        <div class="calendar-foot"><span>${icon('info')}締切が近い順に表示 · クリックで詳細・編集</span>${stats.done ? `<button class="note-link" data-action="clear-completed-tasks" ${disabled}>完了済みを削除</button>` : ''}</div>
      </section>
      <div class="quiet-note">${icon('info')}<p>${taskStore.getStatus().updatedAt ? `最終保存：${html(new Date(taskStore.getStatus().updatedAt).toLocaleString('ja-JP'))}` : '登録した課題はこのブラウザに自動保存されます。'}</p><button class="note-link" data-action="export-tasks">バックアップ</button></div>
    </div><aside class="dashboard-aside" aria-label="課題の追加サポート">${extractCard()}${decomposeNote()}</aside></div>`;
}

function pageHeading() {
  return `<div class="page-heading"><div><div class="eyebrow">ONE TASK AT A TIME</div><h1>やることを、見える場所に。</h1><p>授業の課題も、自分のTodoも。締切が近い順にひと目で。</p></div><div class="heading-actions"><button class="button primary" data-action="add-task" ${taskStore.getStatus().issue ? 'disabled' : ''}>${icon('plus')}課題を追加</button></div></div>`;
}

function extractCard() {
  const disabled = extracting || taskStore.getStatus().issue ? 'disabled' : '';
  return `<section class="ai-card task-ai-card" aria-busy="${extracting}"><div class="ai-card-top"><span class="ai-icon">${icon('sparkles')}</span><span class="ai-beta">AI</span></div><h2>文章から、<br>課題を追加。</h2><form id="extract-task-form"><label class="sr-only" for="extract-text">課題の文章</label><textarea id="extract-text" name="text" rows="3" maxlength="${EXTRACT_TEXT_MAX}" placeholder="例：来週の金曜13時までに情報処理のレポート（A4・2枚）をMoodleで提出" ${extracting ? 'readonly' : ''}></textarea><button class="button ai-button" type="submit" id="extract-submit" ${disabled}>${extracting ? '読み取り中…' : `課題を読み取る ${icon('arrow')}`}</button></form><span class="ai-card-note">文章と授業名・時間をAIに送信します。読み取った内容は、確認してから保存します。</span></section>`;
}

function decomposeNote() {
  return `<section class="todo-placeholder"><div class="aside-heading"><h2>${icon('sparkles')}タスク分解</h2><span class="outline-tag">AI</span></div><p>課題を「資料収集」「下書き」「見直し」などの<br>作業に分け、所要時間の目安を提案します。</p><span class="integration-note"><i></i>課題の詳細画面の「AIで分解」から利用できます</span></section>`;
}

// ---------- 時間割画面の右カラム ----------

export function todoAsideCard() {
  const { byId } = courseIndex();
  const now = new Date();
  const issue = taskStore.getStatus().issue;
  const open = sortTasks(taskStore.getTasks().filter((task) => !task.completed));
  const upcoming = open.slice(0, 4);
  return `<section class="panel todo-aside"><div class="aside-heading"><h2>${icon('todo')}課題・Todo</h2><span class="date-pill">未完了 ${open.length}</span></div>
    ${issue ? `<p class="aside-subtitle">${html(issue.message)}</p>` : upcoming.length ? `<div class="todo-aside-list">${upcoming.map((task) => {
      const course = courseLabel(task, byId);
      return `<button class="todo-aside-item due-${dueStatus(task, now)}" data-task="${task.id}"><span class="todo-aside-dot ${course && !course.missing ? course.color : 'plain'}"></span><span><strong>${html(task.title)}</strong><small>${course ? `${html(course.name)} · ` : ''}${html(dueText(task, now))}</small></span></button>`;
    }).join('')}</div>` : `<p class="aside-subtitle">未完了の課題はありません。</p>`}
    <button class="button secondary full-width" data-view="todo">課題一覧を開く ${icon('arrow')}</button></section>`;
}

// ---------- 設定画面 ----------

export function todoSettingsPanel() {
  const status = taskStore.getStatus();
  return `<section class="panel settings-panel"><div class="section-heading">${icon('todo')}<h2>課題・Todoのデータ</h2><span class="status-pill">localStorage · ${status.issue ? '要確認' : '有効'}</span></div><div class="setting-row"><div><strong>課題の保存</strong><p>このブラウザに保存 · ${taskStore.getTasks().length}件登録済み</p></div></div><div class="backup-controls"><h3>課題のバックアップ</h3><p>JSONファイルで保存・復元できます。時間割のデータは含みません。授業との関連は授業IDで保持されます。</p><div class="backup-buttons"><button class="button secondary" data-action="export-tasks">${status.issue?.code === 'corrupt' ? '元データを保存' : 'ファイルに保存'}</button><button class="button secondary" data-action="import-tasks">ファイルを読み込む</button><button class="button danger" data-action="reset-tasks">課題を初期化</button></div><input class="sr-only" type="file" id="import-task-file" accept=".json,application/json" aria-label="課題のJSONファイル"></div></section>`;
}

// ---------- ダイアログ ----------

export function todoDialog() {
  return `<dialog id="task-dialog" class="course-dialog" aria-labelledby="task-dialog-title"><form id="task-form"><div class="dialog-heading"><div><span class="eyebrow">ONE THING AT A TIME</span><h2 id="task-dialog-title">課題を追加</h2></div><button type="button" class="icon-button" data-action="close-task-dialog" aria-label="閉じる">${icon('close')}</button></div><p class="dialog-description">授業の課題や、自分のTodoを登録しましょう。</p>
    <div id="task-ai-review" class="task-ai-review" role="status" hidden><strong id="task-ai-summary"></strong><ul id="task-ai-uncertain"></ul><details><summary>読み取った文章</summary><p id="task-ai-source"></p></details></div>
    <label class="field">課題名 <span class="required-label">必須</span><input name="title" placeholder="例：ネットワーク演習 レポート第3回" maxlength="80" required></label>
    <label class="field">関連する授業<select name="courseId"></select><small class="field-hint" id="task-course-hint"></small></label>
    <div class="form-row"><label class="field">締切日<input type="date" name="dueDate"></label><label class="field">締切時刻<input type="time" name="dueTime"></label></div>
    <fieldset class="priority-fieldset"><legend>優先度</legend><div class="weekday-options">${taskPriorities.map((priority) => `<label><input type="radio" name="priority" value="${priority}" ${priority === 'normal' ? 'checked' : ''}><span>${priorityLabels[priority]}</span></label>`).join('')}</div></fieldset>
    <label class="field">メモ<textarea name="notes" maxlength="2000" rows="3" placeholder="提出方法、範囲、参考資料など"></textarea></label>
    <fieldset class="subtask-fieldset"><legend>サブタスク<span id="subtask-total" class="subtask-total"></span></legend>
      <ul id="subtask-list" class="subtask-list"></ul>
      <p id="subtask-status" class="subtask-status" role="status"></p>
      <div class="subtask-actions"><button type="button" class="button secondary" data-action="add-subtask">${icon('plus')}追加</button><button type="button" class="button ai-button" data-action="decompose-task" id="decompose-task">${icon('sparkles')}AIで分解</button></div>
      <small class="field-hint">「AIで分解」は課題名・メモ・締切と今のサブタスクをAIに送り、作業の一覧を分け直します。完了済みの作業は残ります。保存するまで課題には反映されません。</small>
    </fieldset>
    <label class="task-completed-field" id="task-completed-field"><input type="checkbox" name="completed"> 完了済みにする</label>
    <div class="form-info">${icon('info')}締切時刻を空欄にすると、その日の終わりまでが締切になります。</div>
    <p id="task-error" class="form-error" role="alert" hidden></p>
    <div id="task-delete-confirm" class="delete-confirm" hidden><strong>この課題を削除しますか？</strong><p>課題一覧から削除されます。この操作は取り消せません。</p><div class="dialog-actions"><button type="button" class="button secondary" data-action="cancel-task-delete">戻る</button><button type="button" class="button danger" data-action="confirm-task-delete">削除する</button></div></div>
    <div class="dialog-actions" id="task-actions"><button class="button danger" type="button" id="delete-task" data-action="request-task-delete" hidden>削除</button><button type="button" class="button secondary" data-action="close-task-dialog">キャンセル</button><button class="button primary" type="submit">保存する ${icon('check')}</button></div></form></dialog>`;
}

function setTaskError(message) {
  const element = document.querySelector('#task-error');
  element.textContent = message;
  element.hidden = !message;
}

function fillCourseSelect(select, task) {
  const { courses, byId } = courseIndex();
  // 関連したコマが消えていても、同じ名前の科目が残っていればその科目を選んだ状態にします。
  const selected = task?.courseId ? (resolveTaskCourse(task, courses)?.id ?? task.courseId) : '';
  const options = ['<option value="">授業に関係しないTodo</option>'];
  for (const group of courseGroups(courses)) {
    const value = group.ids.includes(selected) ? selected : group.ids[0];
    options.push(`<option value="${html(value)}" ${group.ids.includes(selected) ? 'selected' : ''}>${html(group.name)}（${group.slots.join('・')}）</option>`);
  }
  // 授業が削除されていても、利用者が選び直すまで関連を保持します。
  if (selected && !byId.has(selected)) options.push(`<option value="${html(selected)}" selected>${html(task.courseName || '不明な授業')}（授業削除済み）</option>`);
  select.innerHTML = options.join('');
  if (!selected) select.value = '';
  const hint = document.querySelector('#task-course-hint');
  hint.textContent = selected && !byId.has(selected) ? '関連していた授業は時間割から削除されています。必要なら授業を選び直してください。' : courses.length ? '' : '時間割に授業を登録すると、ここから選べます。';
}

// ---------- サブタスク（ダイアログ内で編集し、課題と一緒に保存） ----------

function subtaskRow(item) {
  return `<li class="subtask-row ${item.done ? 'done' : ''}" ${item.id ? `data-subtask-id="${html(item.id)}"` : ''}>
    <label class="subtask-check"><input type="checkbox" class="subtask-done" ${item.done ? 'checked' : ''} aria-label="完了"><span>${icon('check')}</span></label>
    <input class="subtask-title" value="${html(item.title)}" maxlength="80" placeholder="作業名" aria-label="サブタスク名">
    <label class="subtask-minutes"><input type="number" class="subtask-minutes-input" value="${item.minutes ?? ''}" min="1" max="${MAX_SUBTASK_MINUTES}" step="1" inputmode="numeric" aria-label="目安時間（分）"><span>分</span></label>
    <button type="button" class="icon-button subtask-remove" data-action="remove-subtask" aria-label="このサブタスクを削除">${icon('close')}</button>
  </li>`;
}

/** 画面のサブタスク行を読み取ります。strict のときは保存できない入力をエラーにします。 */
function readSubtasks({ strict = false } = {}) {
  const items = [];
  for (const row of document.querySelectorAll('#subtask-list .subtask-row')) {
    const title = row.querySelector('.subtask-title').value.trim();
    const rawMinutes = row.querySelector('.subtask-minutes-input').value.trim();
    if (!title && !rawMinutes) continue;
    if (!title) {
      if (strict) throw new TaskError('サブタスク名を入力するか、空の行を削除してください。');
      continue;
    }
    const minutes = rawMinutes === '' ? null : Number(rawMinutes);
    if (strict && minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_SUBTASK_MINUTES)) {
      throw new TaskError(`「${title}」の目安時間は1〜${MAX_SUBTASK_MINUTES}分の整数で入力してください。`);
    }
    items.push({ ...(row.dataset.subtaskId ? { id: row.dataset.subtaskId } : {}), title, minutes: Number.isInteger(minutes) ? minutes : null, done: row.querySelector('.subtask-done').checked });
  }
  return items;
}

function updateSubtaskSummary() {
  const rows = [...document.querySelectorAll('#subtask-list .subtask-row')];
  const items = readSubtasks();
  const summary = subtaskSummary({ subtasks: items });
  for (const row of rows) row.classList.toggle('done', row.querySelector('.subtask-done').checked);
  document.querySelector('#subtask-total').textContent = summary.total ? `${summary.done ? `${summary.done}/${summary.total} 完了` : `${summary.total}件`}${summary.minutes ? ` · 合計 約${formatMinutes(summary.minutes)}` : ''}${summary.remainingMinutes && summary.done ? ` · 残り 約${formatMinutes(summary.remainingMinutes)}` : ''}` : '';
  const full = rows.length >= MAX_SUBTASKS;
  document.querySelector('[data-action="add-subtask"]').disabled = full;
}

function renderSubtasks(items) {
  const list = document.querySelector('#subtask-list');
  list.innerHTML = items.map(subtaskRow).join('');
  list.hidden = !items.length;
  updateSubtaskSummary();
}

function setDecomposeBusy(busy) {
  const button = document.querySelector('#decompose-task');
  button.disabled = busy;
  button.innerHTML = busy ? '分解中…' : `${icon('sparkles')}AIで分解`;
  const fieldset = document.querySelector('.subtask-fieldset');
  fieldset.setAttribute('aria-busy', String(busy));
  fieldset.disabled = busy;
}

async function decomposeInDialog() {
  const form = document.querySelector('#task-form');
  const title = form.elements.title.value.trim();
  const status = document.querySelector('#subtask-status');
  if (!title) {
    setTaskError('先に課題名を入力してください。課題名をもとに作業を分けます。');
    form.elements.title.focus();
    return;
  }
  // 分け直しは今の一覧を置き換えるため、元に戻せるよう控えておきます（空欄の行も含めて）。
  const before = readSubtasks();
  const run = ++decomposeRun;
  setTaskError('');
  status.textContent = 'AIが作業を分けています…';
  setDecomposeBusy(true); // 待っている間はサブタスク欄を編集できません。
  try {
    const courseName = courseIndex().byId.get(form.elements.courseId.value)?.name || '';
    const result = await api.decomposeTask(buildDecomposeInput({ title, courseName, notes: form.elements.notes.value, dueDate: form.elements.dueDate.value, dueTime: form.elements.dueTime.value }, before));
    if (run !== decomposeRun) return; // ダイアログを閉じた・開き直した場合は結果を使いません。
    const { subtasks, kept, added, removed } = reconcileSubtasks(result, before);
    renderSubtasks(subtasks);
    undoSubtasks = before;
    const total = formatMinutes(subtasks.reduce((sum, item) => sum + (item.minutes ?? 0), 0));
    const summary = before.length
      ? `分け直しました：残した作業 ${kept}件・新しい作業 ${added}件・外した作業 ${removed}件（合計 約${total}）。`
      : `${added}件のサブタスクに分けました（合計 約${total}）。`;
    status.innerHTML = `${html(summary)}内容を確認して「保存する」を押してください。<button type="button" class="note-link" data-action="undo-decompose">元に戻す</button>`;
  } catch (error) {
    if (run !== decomposeRun) return;
    status.textContent = '';
    setTaskError(error.message);
  } finally {
    if (run === decomposeRun) setDecomposeBusy(false);
  }
}

// ---------- AI読み取り結果の確認表示 ----------

const reviewTargets = { title: '[name="title"]', courseId: '[name="courseId"]', dueDate: '[name="dueDate"]', dueTime: '[name="dueTime"]', priority: '.priority-fieldset', notes: '[name="notes"]' };

function clearCheckMark(field) {
  field.classList.remove('needs-check');
  field.querySelector('.check-badge')?.remove();
}

function showReview(review) {
  const box = document.querySelector('#task-ai-review');
  document.querySelectorAll('#task-form .needs-check').forEach(clearCheckMark);
  box.hidden = !review;
  if (!review) return;
  const list = document.querySelector('#task-ai-uncertain');
  list.innerHTML = '';
  if (review.failed) {
    document.querySelector('#task-ai-summary').textContent = 'AIで読み取れなかったため、文章を課題名に入れています。内容を確認・修正してから保存してください。';
  } else {
    document.querySelector('#task-ai-summary').textContent = review.uncertain.length
      ? `AIが読み取った内容です。次の${review.uncertain.length}項目は文章からはっきり決められませんでした。確認してから保存してください。`
      : 'AIが読み取った内容です。はっきりしない項目はありませんでしたが、保存前に確認してください。';
    for (const item of review.uncertain) {
      const li = document.createElement('li');
      const label = document.createElement('b');
      label.textContent = item.label;
      li.append(label, `：${item.reason}`);
      list.append(li);
      const target = document.querySelector(`#task-form ${reviewTargets[item.field]}`);
      const field = target?.closest('.field, fieldset') ?? target;
      if (!field || field.classList.contains('needs-check')) continue;
      field.classList.add('needs-check');
      // 入力欄の上（項目名の横）に「要確認」を表示します。fieldset は legend 側に CSS で表示します。
      if (!field.matches('fieldset')) target.insertAdjacentHTML('beforebegin', '<span class="check-badge">要確認</span>');
    }
  }
  list.hidden = !list.children.length;
  document.querySelector('#task-ai-source').textContent = review.source;
}

/** review: { uncertain: [{ field, label, reason }], source, failed? } — AI読み取り結果から開くときだけ渡します。 */
export function openTask(taskId, preset = {}, review = null) {
  const issue = taskStore.getStatus().issue;
  if (issue) { ctx.notify(issue.message); return; }
  const task = taskId ? taskStore.getTasks().find((item) => item.id === taskId) : null;
  if (taskId && !task) { ctx.notify('課題が見つかりません。最新の一覧を確認してください。'); return; }
  const form = document.querySelector('#task-form');
  form.reset();
  editingTask = task ? { ...task } : null;
  externalChange = false;
  openedFromExtraction = Boolean(review);
  decomposeRun += 1;
  setDecomposeBusy(false);
  document.querySelector('#subtask-status').textContent = '';
  undoSubtasks = null;
  setTaskError('');
  document.querySelector('#task-delete-confirm').hidden = true;
  document.querySelector('#task-actions').hidden = false;
  document.querySelector('#task-dialog-title').textContent = task ? '課題の詳細・編集' : review ? '読み取った課題を確認' : '課題を追加';
  document.querySelector('#delete-task').hidden = !task;
  document.querySelector('#task-completed-field').hidden = !task;
  const values = task || { priority: 'normal', ...preset };
  fillCourseSelect(form.elements.courseId, values);
  for (const name of ['title', 'dueDate', 'dueTime', 'notes']) form.elements[name].value = values[name] || '';
  form.elements.priority.value = values.priority || 'normal';
  form.elements.completed.checked = Boolean(task?.completed);
  renderSubtasks(values.subtasks ?? []);
  showReview(review);
  document.querySelector('#task-dialog').showModal();
  // 確認が必要な項目があれば、最初の項目から確認できるようにします。
  const first = form.querySelector('.needs-check');
  (first?.matches('fieldset') ? first.querySelector('input:checked, input') : first?.querySelector('input, select, textarea') ?? form.elements.title).focus();
}

function readTaskForm(form) {
  const data = new FormData(form);
  const courseId = data.get('courseId') || '';
  const { byId } = courseIndex();
  const keepName = editingTask && editingTask.courseId === courseId ? editingTask.courseName : '';
  return {
    title: data.get('title'),
    courseId,
    courseName: byId.get(courseId)?.name || keepName,
    dueDate: data.get('dueDate') || '',
    dueTime: data.get('dueTime') || '',
    priority: data.get('priority') || 'normal',
    notes: data.get('notes') || '',
    subtasks: readSubtasks({ strict: true }),
    completed: editingTask ? data.get('completed') === 'on' : false,
  };
}

function finishTaskChange(message) {
  externalChange = false;
  const dialog = document.querySelector('#task-dialog');
  if (dialog.open) dialog.close();
  ctx.rerender();
  ctx.notify(message);
}

function handleTaskError(error) {
  ctx.renderContent();
  setTaskError(error.message);
  document.querySelector('#task-error').scrollIntoView({ block: 'nearest' });
}

// ---------- バックアップ ----------

function exportTasks() {
  try {
    const blob = new Blob([taskStore.exportJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `campus-planner-tasks-${taskStore.getStatus().issue ? 'recovery-' : ''}${localDate(new Date())}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    ctx.notify('課題のバックアップをダウンロードしました。');
  } catch (error) { ctx.notify(error.message); }
}

async function importTasks(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  try {
    assertTaskBackupSize(file.size);
    const snapshot = parseTaskBackup(await file.text());
    ctx.confirmDataChange('課題を読み込む', `「${file.name}」の${snapshot.tasks.length}件の課題を読み込みます。\n現在の課題（${taskStore.getTasks().length}件）は置き換わります。必要なら先にバックアップしてください。`, () => taskStore.replace(snapshot.tasks), '課題を保存しました。');
  } catch (error) { ctx.notify(error.message); }
}

// ---------- イベント ----------

export function handleTodoClick(button) {
  const action = button.dataset.action;
  if (button.dataset.task) { openTask(button.dataset.task); return true; }
  if (button.dataset.taskStatus) {
    filters.status = button.dataset.taskStatus;
    ctx.renderContent();
    document.querySelector(`[data-task-status="${filters.status}"]`)?.focus({ preventScroll: true });
    return true;
  }
  switch (action) {
    case 'add-task': openTask(null); return true;
    case 'add-subtask': {
      const list = document.querySelector('#subtask-list');
      if (list.children.length >= MAX_SUBTASKS) return true;
      // 入力途中の行を消さないよう、再描画せずに1行追加します。
      list.insertAdjacentHTML('beforeend', subtaskRow({ title: '', minutes: null, done: false }));
      list.hidden = false;
      updateSubtaskSummary();
      list.lastElementChild.querySelector('.subtask-title').focus();
      return true;
    }
    case 'remove-subtask': {
      const row = button.closest('.subtask-row');
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      document.querySelector('#subtask-list').hidden = !document.querySelector('#subtask-list .subtask-row');
      updateSubtaskSummary();
      (next?.querySelector('.subtask-title') ?? document.querySelector('[data-action="add-subtask"]')).focus();
      return true;
    }
    case 'decompose-task': decomposeInDialog(); return true;
    case 'undo-decompose':
      if (undoSubtasks) renderSubtasks(undoSubtasks);
      undoSubtasks = null;
      document.querySelector('#subtask-status').textContent = '分け直す前の一覧に戻しました。';
      document.querySelector('#decompose-task').focus();
      return true;
    case 'close-task-dialog': document.querySelector('#task-dialog').close(); return true;
    case 'request-task-delete':
      document.querySelector('#task-delete-confirm').hidden = false;
      document.querySelector('#task-actions').hidden = true;
      document.querySelector('[data-action="cancel-task-delete"]').focus();
      return true;
    case 'cancel-task-delete':
      document.querySelector('#task-delete-confirm').hidden = true;
      document.querySelector('#task-actions').hidden = false;
      document.querySelector('#delete-task').focus();
      return true;
    case 'confirm-task-delete':
      try {
        taskStore.remove(editingTask.id, editingTask);
        finishTaskChange('課題を削除しました。');
      } catch (error) { handleTaskError(error); }
      return true;
    case 'clear-completed-tasks': {
      const count = taskStore.getTasks().filter((task) => task.completed).length;
      ctx.confirmDataChange('完了済みの課題を削除', `完了済みの課題${count}件を削除します。この操作は取り消せません。`, () => taskStore.removeCompleted(), '完了済みの課題を削除しました。');
      return true;
    }
    case 'export-tasks': exportTasks(); return true;
    case 'import-tasks': document.querySelector('#import-task-file').click(); return true;
    case 'reset-tasks':
      ctx.confirmDataChange('課題を初期化', 'このブラウザの課題・Todoをすべて削除します。必要なら先にバックアップしてください。\n時間割のデータには影響しません。', () => taskStore.replace([]), '課題を初期化しました。');
      return true;
    case 'retry-task-storage': taskStore.reload(); ctx.rerender(); return true;
    default: return false;
  }
}

export async function handleTodoChange(event) {
  const target = event.target;
  if (target.dataset.taskToggle) {
    const task = taskStore.getTasks().find((item) => item.id === target.dataset.taskToggle);
    try {
      if (!task) throw new Error('課題が見つかりません。最新の一覧を確認してください。');
      taskStore.setCompleted(task.id, target.checked, task);
      ctx.renderContent();
      ctx.notify(target.checked ? `「${task.title}」を完了にしました。` : `「${task.title}」を未完了に戻しました。`);
    } catch (error) {
      ctx.renderContent();
      ctx.notify(error.message);
    }
    return true;
  }
  if (target.id === 'task-course-filter') {
    filters.course = target.value;
    ctx.renderContent();
    document.querySelector('#task-course-filter')?.focus();
    return true;
  }
  if (target.id === 'import-task-file') { await importTasks(target); return true; }
  if (target.closest('#task-form')) {
    // 利用者が確認・修正した項目は、確認マークを外します。
    const field = target.closest('.needs-check');
    if (field) clearCheckMark(field);
    if (target.closest('#subtask-list')) updateSubtaskSummary();
    return true;
  }
  return false;
}

export async function handleTodoSubmit(event) {
  const form = event.target;
  if (form.id === 'task-form') {
    event.preventDefault();
    try {
      const input = readTaskForm(form);
      if (editingTask) taskStore.update(editingTask.id, input, editingTask);
      else taskStore.create(input);
      // 読み取りから登録できたら、元の文章は下書きとして残しません。
      if (openedFromExtraction) document.querySelector('#extract-text')?.form?.reset();
      finishTaskChange(editingTask ? '課題を更新しました。' : '課題を登録しました。');
    } catch (error) { handleTaskError(error); }
    return true;
  }
  if (form.id === 'quick-task-form') {
    event.preventDefault();
    try {
      const data = new FormData(form);
      const task = taskStore.create({ title: data.get('title'), dueDate: data.get('dueDate') || '', priority: 'normal' });
      if (filters.status === 'done' || filters.status === 'overdue') filters.status = 'open';
      if (filters.course !== 'all' && filters.course !== 'none') filters.course = 'all';
      form.reset(); // 追加済みの内容を下書きとして復元しないよう、先に空にします。
      ctx.renderContent();
      document.querySelector('#quick-title')?.focus();
      ctx.notify(`「${task.title}」を追加しました。授業の関連付けや締切時刻は、クリックして編集できます。`);
    } catch (error) { ctx.notify(error.message); }
    return true;
  }
  if (form.id === 'extract-task-form') {
    event.preventDefault();
    await extractFromText(new FormData(form).get('text').trim());
    return true;
  }
  return false;
}

function setExtracting(active) {
  extracting = active;
  const button = document.querySelector('#extract-submit');
  if (!button) return;
  button.disabled = active || Boolean(taskStore.getStatus().issue);
  button.innerHTML = active ? '読み取り中…' : `課題を読み取る ${icon('arrow')}`;
  document.querySelector('#extract-text').readOnly = active;
  button.closest('.task-ai-card')?.setAttribute('aria-busy', String(active));
}

/** 文章を AI で読み取り、確認用のダイアログに入れます。保存は利用者が確認してから行います。 */
async function extractFromText(text) {
  if (extracting) return;
  if (!text) { ctx.notify('課題の内容を文章で入力してください。'); return; }
  const issue = taskStore.getStatus().issue;
  if (issue) { ctx.notify(issue.message); return; }
  const groups = courseGroups(ctx.getCourses());
  // 同じ科目の複数コマは、課題ダイアログの選択肢と同じく最初のコマのIDで渡します。
  const input = buildExtractInput(text, groups.map((group) => ({ id: group.ids[0], name: group.name, slots: group.times })));
  let preset;
  let review;
  setExtracting(true);
  try {
    const { values, uncertain } = normalizeExtraction(await api.extractTask(input), { text: input.text, courseIds: groups.map((group) => group.ids[0]), today: input.today });
    preset = values;
    review = { uncertain, source: input.text };
  } catch (error) {
    ctx.notify(`${error.message} 文章の内容で入力画面を開きます。`);
    preset = { title: input.text.slice(0, 80) };
    review = { failed: true, uncertain: [], source: input.text };
  } finally {
    setExtracting(false);
  }
  // 待っている間に別のダイアログが開かれた場合は、その操作を優先します（文章は入力欄に残ります）。
  if (document.querySelector('dialog[open]')) {
    ctx.notify('読み取りが終わりましたが、別の画面が開いているため表示できません。閉じてからもう一度お試しください。');
    return;
  }
  openTask(null, preset, review);
}

export function isTaskDialogOpen() {
  return Boolean(document.querySelector('#task-dialog')?.open);
}

/** 課題ダイアログが閉じられたとき。別タブの変更を保留していた場合は反映します。 */
export function handleTodoDialogClose(event) {
  if (event.target.id === 'data-dialog') {
    // 確認ダイアログ表示中に別タブで課題が変わっていれば、閉じた後に反映します。
    // （確認ダイアログは時間割側でも後処理するため false を返します）
    if (pendingTaskSync) {
      pendingTaskSync = false;
      taskStore.reload();
      ctx.renderContent();
    }
    return false;
  }
  if (event.target.id !== 'task-dialog') return false;
  editingTask = null;
  openedFromExtraction = false;
  decomposeRun += 1; // 分解の途中で閉じた場合、その結果は使いません。
  setDecomposeBusy(false);
  if (externalChange) {
    externalChange = false;
    taskStore.reload();
    ctx.rerender();
  }
  return true;
}

/** storage イベント。課題キー以外は false を返します。 */
export function handleTodoStorage(event) {
  if (event.key !== TASK_STORAGE_KEY && event.key !== null) return false;
  if (isTaskDialogOpen()) {
    externalChange = true;
    setTaskError('別のタブで課題が更新されました。入力内容は残しています。保存時に最新の内容を確認します。');
    return true;
  }
  if (document.querySelector('#data-dialog')?.open) {
    pendingTaskSync = true;
    return true;
  }
  taskStore.reload();
  ctx.renderContent();
  return true;
}
