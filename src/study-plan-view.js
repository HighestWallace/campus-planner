import { icon } from './components/icons.js';
import { escapeHtml as html } from './components/html.js';
import { weekdays } from './data/timetable.js';
import { AI_ERRORS, api } from './services/api.js';
import { courseStore } from './services/courses.js';
import { taskStore } from './services/tasks.js';
import { availableSlots, checkConditions, checkPlan, dateInWeek, defaultEstimateMinutes, isBlockedTime, schedule, weekStart } from './services/study-plan.js';
import { isClockTime, localNow } from './services/local-time.js';

let week;
let followsCurrentWeek = true;
const drafts = new Map();
export const STUDY_PLAN_STORAGE_PREFIX = 'campus-planner.study-plan.v1.';
const keyFor = (date) => STUDY_PLAN_STORAGE_PREFIX + date;
const isDay = (value) => Number.isInteger(value) && value >= 0 && value < 7;

export function refreshDefaultPlanWeek() {
  if (!followsCurrentWeek) return false;
  const next = weekStart(localNow().date);
  if (next === week) return false;
  week = next;
  return true;
}

function parseSavedPlan(raw, planWeek) {
  const { settings, estimates, sessions, shortages } = JSON.parse(raw);
  if (settings?.week !== planWeek || !Array.isArray(settings.days) || !settings.days.every(isDay)
    || !isClockTime(settings.startTime) || !isClockTime(settings.endTime) || !Number.isInteger(settings.dailyMinutes)
    || typeof settings.preferences !== 'string'
    || (settings.blockedTimes !== undefined && (!Array.isArray(settings.blockedTimes) || !settings.blockedTimes.every(isBlockedTime)))
    || !Array.isArray(estimates) || !estimates.every((entry) => Array.isArray(entry) && typeof entry[0] === 'string'
      && typeof entry[1]?.selected === 'boolean' && Number.isInteger(entry[1]?.minutes))
    || !Array.isArray(sessions) || !sessions.every((item) => typeof item?.taskId === 'string'
      && typeof item.title === 'string' && isDay(item.day) && isClockTime(item.startTime) && isClockTime(item.endTime))
    || !Array.isArray(shortages) || !shortages.every((item) => typeof item?.title === 'string' && Number.isInteger(item.minutes))) {
    throw new Error();
  }
  return { settings, estimates: new Map(estimates), sessions, shortages };
}

export function savedStudySessions(planWeek) {
  try {
    const raw = localStorage.getItem(keyFor(planWeek));
    return raw === null ? [] : parseSavedPlan(raw, planWeek).sessions;
  } catch {
    return [];
  }
}

function currentDraft() {
  if (drafts.has(week)) return drafts.get(week);
  const draft = {
    settings: { week, days: [0, 1, 2, 3, 4], startTime: '16:30', endTime: '20:00', dailyMinutes: 90, preferences: '' },
    estimates: new Map(), sessions: [], shortages: [], ready: false, saved: false, busy: false, error: '',
  };
  try {
    draft.raw = localStorage.getItem(keyFor(week));
    if (draft.raw !== null) {
      Object.assign(draft, parseSavedPlan(draft.raw, week), { ready: true, saved: true });
    }
  } catch {
    draft.storageError = '保存済みの計画を読み込めません。元のデータは保持しています。';
  }
  drafts.set(week, draft);
  return draft;
}

function estimate(draft, task) {
  return draft.estimates.get(task.id) ?? { selected: !draft.raw || Boolean(draft.storageError), minutes: defaultEstimateMinutes(task) };
}

function selectedTasks(draft) {
  return taskStore.getTasks().filter((task) => !task.completed && estimate(draft, task).selected)
    .map((task) => ({ ...task, minutes: estimate(draft, task).minutes }));
}

function readSources() {
  const issue = courseStore.getStatus().issue ?? taskStore.getStatus().issue;
  if (issue) throw new Error(issue.message);
  return courseStore.getCourses();
}

function taskControls(draft) {
  const tasks = taskStore.getTasks().filter((task) => !task.completed);
  if (!tasks.length) return '<p class="form-info">計画を作るには、課題・Todoに未完了の項目を登録してください。</p>';
  return `<details class="plan-tasks" ${draft.tasksOpen ? 'open' : ''}><summary>対象の課題と見積もり（${tasks.length}件）</summary><p class="field-hint">初期値は、サブタスクがある課題は未完了サブタスクの目安時間の合計、ない課題は60分です。対象と残りの作業時間を調整できます。</p><div class="plan-task-list">${tasks.map((task) => {
    const { selected, minutes } = estimate(draft, task);
    return `<div class="plan-task-row"><label><input type="checkbox" data-plan-task="${html(task.id)}" name="selected" ${selected ? 'checked' : ''}> ${html(task.title)}</label><label class="field"><span class="sr-only">${html(task.title)}の残り時間（分）</span><input type="number" data-plan-task="${html(task.id)}" name="minutes" inputmode="numeric" value="${html(minutes || '')}" ${selected ? '' : 'disabled'}></label></div>`;
  }).join('')}</div></details>`;
}

function sessionEditor(session, index, tasks) {
  const missing = !tasks.some((task) => task.id === session.taskId);
  return `<fieldset class="plan-session-editor" data-session="${index}">
    <legend>予定 ${index + 1}</legend>
    <label class="field">課題<select name="taskId">${missing ? `<option value="${html(session.taskId)}" selected>課題を選び直してください</option>` : ''}${tasks.map((task) => `<option value="${html(task.id)}" ${session.taskId === task.id ? 'selected' : ''}>${html(task.title)}</option>`).join('')}</select></label>
    <label class="field">作業名<input name="title" value="${html(session.title)}" maxlength="80" required></label>
    <label class="field">曜日<select name="day">${weekdays.map((_, day) => `<option value="${day}" ${session.day === day ? 'selected' : ''}>${weekdays[day]}曜日</option>`).join('')}</select></label>
    <div class="form-row"><label class="field">開始<input name="startTime" type="time" step="60" value="${html(session.startTime)}" required></label><label class="field">終了<input name="endTime" type="time" step="60" value="${html(session.endTime)}" required></label></div>
    <button class="button danger" type="button" data-plan-action="remove" data-index="${index}">この予定を削除</button>
  </fieldset>`;
}

export function studyPlanPanels() {
  refreshDefaultPlanWeek();
  const draft = currentDraft();
  const { settings, sessions, saved, ready, shortages } = draft;
  const tasks = selectedTasks(draft);
  return `<div class="plan-layout">
    <section class="panel plan-settings"><div class="section-heading">${icon('settings')}<h2>計画の条件</h2></div>
      <label class="field">対象の週（月曜始まり）<input id="plan-week" type="date" value="${week}" required></label>
      <form id="plan-form"><fieldset>
        <fieldset class="weekday-fieldset"><legend>学習する曜日</legend><div class="weekday-options">${weekdays.map((day, i) => `<label><input type="checkbox" name="days" value="${i}" ${settings.days.includes(i) ? 'checked' : ''}><span>${day}</span></label>`).join('')}</div></fieldset>
        <div class="form-row"><label class="field">開始時間<input type="time" name="startTime" value="${html(settings.startTime)}" required></label><label class="field">終了時間<input type="time" name="endTime" value="${html(settings.endTime)}" required></label></div>
        <label class="field">1日の学習上限（分）<input type="number" name="dailyMinutes" value="${html(settings.dailyMinutes || '')}" min="1" max="720" required></label>
        ${taskControls(draft)}
        <label class="field">学習の希望（AI生成時）<textarea name="preferences" rows="3" maxlength="500" placeholder="例：金曜日は軽めに。">${html(settings.preferences)}</textarea></label>
        <div class="plan-generate">
          <button class="button primary full-width" type="submit" value="ai">${icon('sparkles')}AIで学習計画を作成</button>
          <button class="button secondary full-width" type="submit" value="local">AIを使わずに作成</button>
        </div>
      </fieldset></form>
    </section>
    <section class="panel plan-result">
      <div class="panel-heading"><div class="panel-title"><h2 id="plan-result-title" tabindex="-1">週間学習プラン</h2><span class="subtle-tag">現地時間</span></div><span class="result-status" role="status">${saved ? '保存済み' : ready ? '未保存' : '未作成'}</span></div>
      <div class="plan-body">
        ${draft.storageError ? `<p class="form-error" role="alert">${html(draft.storageError)}</p>` : ''}
        ${draft.storageError && typeof draft.raw === 'string' ? `<div class="backup-buttons">
          <button class="button secondary" type="button" data-plan-action="backup">元データを保存</button>
          <button class="button danger" type="button" data-plan-action="discard">破損データを削除</button>
        </div>` : ''}
        ${draft.error ? `<p id="plan-error" class="form-error" role="alert" tabindex="-1">${html(draft.error)}</p>` : ''}
        ${settings.blockedTimes?.length ? `<div class="form-info"><div><strong>学習できない時間</strong><br>${settings.blockedTimes.map((block) => `${weekdays[block.day]}曜 ${block.startTime}–${block.endTime}`).join('、')}</div></div>` : ''}
        ${shortages.length ? `<div class="form-info plan-shortage" role="status"><div><strong>学習時間が不足しています</strong><ul>${shortages.map((task) => `<li>${html(task.title)}：あと ${task.minutes} 分</li>`).join('')}</ul></div></div>` : ''}
        ${sessions.length ? '' : `<div class="plan-empty">${icon('calendar')}<h2>${ready ? '予定がまだありません' : '空き時間から学習計画をつくる'}</h2><p>条件を選んで作成するか、予定を追加してください。</p></div>`}
        <form id="plan-edit"><fieldset>
          ${sessions.map((session, index) => sessionEditor(session, index, tasks)).join('')}
          <div class="plan-actions">
            <button class="button secondary" type="button" data-plan-action="add">予定を追加</button>
            <div class="plan-save-actions">
              ${saved && sessions.length ? `<button class="button secondary" type="button" data-timetable-week="${settings.week}">時間割で見る</button>` : ''}
              <button class="button primary" type="submit" ${ready && !draft.storageError ? '' : 'disabled'}>${icon('check')}確認して保存</button>
            </div>
          </div>
        </fieldset></form>
      </div>
      <div class="result-footer">${icon('check')}週ごとに、このブラウザに保存します。${dateInWeek(week, 0)} 〜 ${dateInWeek(week, 6)}</div>
    </section></div>`;
}

function markChanged(draft) {
  draft.saved = false;
  draft.shortages = [];
  draft.error = '';
  document.querySelector('.plan-shortage')?.remove();
  document.querySelector('#plan-error')?.remove();
  document.querySelector('#plan-edit [data-timetable-week]')?.remove();
  const status = document.querySelector('.plan-result .result-status');
  if (status && draft.ready) status.textContent = '未保存';
}

export function handlePlanInput(input) {
  const form = input.closest('form');
  if (!['plan-form', 'plan-edit'].includes(form?.id)) return;
  const draft = currentDraft();
  if (input.dataset.planTask !== undefined) {
    const id = input.dataset.planTask;
    const entry = estimate(draft, { id });
    entry[input.name] = input.name === 'selected' ? input.checked : Number(input.value);
    draft.estimates.set(id, entry);
    if (input.name === 'selected') {
      input.closest('.plan-task-row').querySelector('[name="minutes"]').disabled = !input.checked;
      const options = selectedTasks(draft);
      for (const select of document.querySelectorAll('#plan-edit select[name="taskId"]')) {
        const session = draft.sessions[Number(select.closest('[data-session]').dataset.session)];
        const missing = !options.some((task) => task.id === session.taskId);
        select.replaceChildren(...(missing ? [new Option('課題を選び直してください', session.taskId)] : []),
          ...options.map((task) => new Option(task.title, task.id)));
        select.value = session.taskId;
      }
    }
  } else if (form.id === 'plan-form') {
    if (input.name === 'days') draft.settings.days = [...form.querySelectorAll('[name="days"]:checked')].map((day) => Number(day.value));
    else draft.settings[input.name] = input.name === 'dailyMinutes' ? Number(input.value) : input.value;
  } else {
    const index = Number(input.closest('[data-session]').dataset.session);
    draft.sessions[index][input.name] = input.name === 'day' ? Number(input.value) : input.value;
  }
  markChanged(draft);
}

export function changePlanWeek(input, render) {
  const next = weekStart(input.value);
  if (next) {
    week = next;
    followsCurrentWeek = false;
  }
  render();
  document.querySelector('#plan-week')?.focus({ preventScroll: true });
}

export function handlePlanClick(button, render, confirmDataChange) {
  const action = button.dataset.planAction;
  if (!action) return false;
  const draft = currentDraft();
  if (draft.busy) return true;
  if (action === 'backup') {
    const url = URL.createObjectURL(new Blob([draft.raw], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `campus-planner-study-plan-recovery-${draft.settings.week}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }
  if (action === 'discard') {
    confirmDataChange(
      '破損した学習計画を削除',
      'この週の破損データを削除します。必要な場合は、先に元データをファイルに保存してください。',
      () => {
        const key = keyFor(draft.settings.week);
        if (localStorage.getItem(key) !== draft.raw) {
          throw new Error('別のタブでこの週の計画が更新されました。ページを再読み込みしてください。');
        }
        localStorage.removeItem(key);
        draft.raw = null;
        draft.storageError = '';
      },
      '破損データを削除しました。新しい計画を保存できます。',
    );
    return true;
  }
  markChanged(draft);
  if (action === 'remove') draft.sessions.splice(Number(button.dataset.index), 1);
  if (action === 'add') {
    const task = selectedTasks(draft)[0];
    if (!task) draft.error = '計画に含める未完了の課題を選択してください。';
    else {
      draft.sessions.push({
        taskId: task.id, title: task.title, day: draft.settings.days[0] ?? 0,
        startTime: draft.settings.startTime, endTime: '',
      });
      draft.ready = true;
    }
  }
  render();
  const target = draft.error ? '#plan-error' : action === 'add' ? '[data-session]:last-of-type [name="title"]' : '[data-plan-action="add"]';
  document.querySelector(target)?.focus({ preventScroll: true });
  return true;
}

function save(draft, tasks, courses) {
  draft.shortages = checkPlan(draft.settings, tasks, courses, draft.sessions);
  const key = keyFor(draft.settings.week);
  if (localStorage.getItem(key) !== draft.raw) {
    throw new Error('別のタブでこの週の計画が更新されました。内容を確認してからページを再読み込みしてください。');
  }
  const estimates = new Map(tasks.map((task) => [task.id, estimate(draft, task)])
    .concat([...draft.estimates].filter(([, entry]) => !entry.selected)));
  const raw = JSON.stringify({
    settings: draft.settings, estimates: [...estimates], sessions: draft.sessions, shortages: draft.shortages,
  });
  try {
    localStorage.setItem(key, raw);
  } catch {
    throw new Error('計画を保存できませんでした。ブラウザの保存領域を確認してください。');
  }
  Object.assign(draft, { raw, estimates, saved: true });
}

export async function submitPlan(form, ai, render, notify, setLoading) {
  const draft = currentDraft();
  if (draft.busy) return;
  draft.error = '';
  try {
    let courses = readSources();
    let tasks = selectedTasks(draft);
    if (form.id === 'plan-edit') {
      if (draft.storageError || !draft.ready) return;
      save(draft, tasks, courses);
      notify('学習計画を保存しました。');
    } else {
      let settings = draft.settings;
      checkConditions(settings, tasks);
      const slots = availableSlots(ai ? { ...settings, blockedTimes: [] } : settings, courses);
      let advice;
      const requestedTasks = tasks;
      if (ai && slots.length) {
        draft.busy = true;
        setLoading(true);
        advice = await api.generateStudyPlan({
          week: draft.settings.week, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, dailyMinutes: draft.settings.dailyMinutes,
          preferences: draft.settings.preferences, slots,
          tasks: tasks.map((task, i) => ({
            task: i + 1, title: task.title, dueDate: task.dueDate, dueTime: task.dueTime,
            minutes: task.minutes, priority: task.priority,
          })),
        });
        if (!Array.isArray(advice.tasks) || !Array.isArray(advice.dayOrder)
          || !Array.isArray(advice.blockedTimes) || !advice.blockedTimes.every(isBlockedTime)) {
          throw new Error(AI_ERRORS.invalidResponse);
        }
        settings = { ...settings, blockedTimes: advice.blockedTimes };
        courses = readSources();
        tasks = selectedTasks(draft);
      }
      const now = localNow();
      const sessions = schedule(settings, tasks, availableSlots(settings, courses, now), advice, requestedTasks);
      draft.shortages = checkPlan(settings, tasks, courses, sessions, now);
      Object.assign(draft, { settings, sessions, ready: true, saved: false });
    }
  } catch (error) {
    draft.error = error.message;
  } finally {
    const wasLoading = draft.busy;
    draft.busy = false;
    if (wasLoading) setLoading(false);
    render();
    if (draft.settings.week === week) {
      const target = document.querySelector('#plan-error') ?? (wasLoading ? document.querySelector('#plan-result-title') : null)
        ?? (form.id === 'plan-edit' && draft.saved ? document.querySelector('#plan-edit [data-timetable-week]') : null);
      target?.focus({ preventScroll: !wasLoading });
    }
  }
}

export function rememberPlanTaskList(details) {
  if (details.matches?.('.plan-tasks') && details.isConnected) currentDraft().tasksOpen = details.open;
}
