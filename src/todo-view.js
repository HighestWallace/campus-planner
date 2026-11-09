// 課題・Todo画面（メンバーB）。app.js から呼び出され、授業データは courseStore 経由で読むだけです。
import { icon } from './components/icons.js';
import { escapeHtml as html } from './components/html.js';
import { weekdays } from './data/timetable.js';
import { formatTimeRange } from './services/local-time.js';
import { TASK_STORAGE_KEY, priorityLabels, taskPriorities, dueAt, dueStatus, sortTasks, filterTasks, getTaskStats, parseTaskBackup, assertTaskBackupSize } from './services/task-store.js';
import { taskStore } from './services/tasks.js';
import { api } from './services/api.js';

const filters = { status: 'open', course: 'all' };
let editingTask = null;
let externalChange = false;
let pendingTaskSync = false;
let ctx = { notify: () => {}, rerender: () => {}, renderContent: () => {}, confirmDataChange: () => {}, getCourses: () => [] };

export function initTodo(context) { ctx = { ...ctx, ...context }; }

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
    if (!groups.has(key)) groups.set(key, { name: course.name, code: course.code, color: course.color, ids: [], slots: [] });
    const group = groups.get(key);
    group.ids.push(course.id);
    group.slots.push(`${weekdays[course.day]} ${formatTimeRange(course)}`);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

function courseLabel(task, byId) {
  if (!task.courseId) return null;
  const course = byId.get(task.courseId);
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
        ${task.notes ? `<span class="task-has-notes" title="メモあり">${icon('list')}</span>` : ''}
      </span>
    </button>
  </article>`;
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

/** 授業が削除された課題があるか。「削除済みの授業」選択肢の表示と絞り込みの有効性の両方に使います。 */
function hasMissingCourse(courses, tasks) {
  const known = new Set(courses.map((course) => course.id));
  return tasks.some((task) => task.courseId && !known.has(task.courseId));
}

function courseFilterOptions(courses, tasks) {
  const groups = courseGroups(courses);
  const hasMissing = hasMissingCourse(courses, tasks);
  const option = (value, label) => `<option value="${html(value)}" ${filters.course === value ? 'selected' : ''}>${html(label)}</option>`;
  // 同科目の複数コマはまとめて絞り込めるよう、IDをカンマで連結します。
  return [option('all', 'すべての授業'), option('none', '授業に関係しないTodo'), ...groups.map((group) => option(group.ids.join(','), group.name)), hasMissing ? option('missing', '削除済みの授業') : ''].join('');
}

function applyFilters(tasks, courses) {
  const courseIds = new Set(courses.map((course) => course.id));
  if (filters.course.includes(',') || (filters.course !== 'all' && filters.course !== 'none' && filters.course !== 'missing')) {
    const ids = new Set(filters.course.split(','));
    return filterTasks(tasks, { status: filters.status }).filter((task) => ids.has(task.courseId));
  }
  return filterTasks(tasks, { status: filters.status, course: filters.course, courseIds });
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
  return `<section class="ai-card task-ai-card"><div class="ai-card-top"><span class="ai-icon">${icon('sparkles')}</span><span class="ai-beta">AI · 準備中</span></div><h2>文章から、<br>課題を追加。</h2><form id="extract-task-form"><label class="sr-only" for="extract-text">課題の文章</label><textarea id="extract-text" name="text" rows="3" maxlength="500" placeholder="例：金曜日までに情報処理のレポートを提出"></textarea><button class="button ai-button" type="submit">課題を読み取る ${icon('arrow')}</button></form><span class="ai-card-note">読み取った内容は、確認してから保存します。</span></section>`;
}

function decomposeNote() {
  return `<section class="todo-placeholder"><div class="aside-heading"><h2>${icon('sparkles')}タスク分解</h2><span class="outline-tag">COMING SOON</span></div><p>課題を「資料収集」「下書き」「見直し」などの<br>作業に分け、所要時間の目安を提案します。</p><span class="integration-note"><i></i>課題の詳細画面から利用予定</span></section>`;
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
    <label class="field">課題名 <span class="required-label">必須</span><input name="title" placeholder="例：ネットワーク演習 レポート第3回" maxlength="80" required></label>
    <label class="field">関連する授業<select name="courseId"></select><small class="field-hint" id="task-course-hint"></small></label>
    <div class="form-row"><label class="field">締切日<input type="date" name="dueDate"></label><label class="field">締切時刻<input type="time" name="dueTime"></label></div>
    <fieldset class="priority-fieldset"><legend>優先度</legend><div class="weekday-options">${taskPriorities.map((priority) => `<label><input type="radio" name="priority" value="${priority}" ${priority === 'normal' ? 'checked' : ''}><span>${priorityLabels[priority]}</span></label>`).join('')}</div></fieldset>
    <label class="field">メモ<textarea name="notes" maxlength="2000" rows="3" placeholder="提出方法、範囲、参考資料など"></textarea></label>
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
  const selected = task?.courseId || '';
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

export function openTask(taskId, preset = {}) {
  const issue = taskStore.getStatus().issue;
  if (issue) { ctx.notify(issue.message); return; }
  const task = taskId ? taskStore.getTasks().find((item) => item.id === taskId) : null;
  if (taskId && !task) { ctx.notify('課題が見つかりません。最新の一覧を確認してください。'); return; }
  const form = document.querySelector('#task-form');
  form.reset();
  editingTask = task ? { ...task } : null;
  externalChange = false;
  setTaskError('');
  document.querySelector('#task-delete-confirm').hidden = true;
  document.querySelector('#task-actions').hidden = false;
  document.querySelector('#task-dialog-title').textContent = task ? '課題の詳細・編集' : '課題を追加';
  document.querySelector('#delete-task').hidden = !task;
  document.querySelector('#task-completed-field').hidden = !task;
  const values = task || { priority: 'normal', ...preset };
  fillCourseSelect(form.elements.courseId, values);
  for (const name of ['title', 'dueDate', 'dueTime', 'notes']) form.elements[name].value = values[name] || '';
  form.elements.priority.value = values.priority || 'normal';
  form.elements.completed.checked = Boolean(task?.completed);
  document.querySelector('#task-dialog').showModal();
  form.elements.title.focus();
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
    const text = new FormData(form).get('text').trim();
    if (!text) { ctx.notify('課題の内容を文章で入力してください。'); return true; }
    try {
      // 将来：抽出結果をダイアログに入れ、利用者が確認してから保存します。
      const result = await api.extractTask({ text, courses: ctx.getCourses().map(({ id, name }) => ({ id, name })), today: localDate(new Date()) });
      openTask(null, result);
    } catch (error) {
      ctx.notify(`${error.message} 文章の内容で入力画面を開きます。`);
      openTask(null, { title: text.slice(0, 80) });
    }
    return true;
  }
  return false;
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
