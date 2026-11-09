import { icon } from './components/icons.js';
import { periods, weekdays, weekdayAbbreviations, courseColors, courseCategories } from './data/timetable.js';
import { demoCourses } from './data/demo.js';
import { escapeHtml as html } from './components/html.js';
import { COURSE_STORAGE_KEY, findConflict, conflictMessage, getTimetableStats, parseBackup } from './services/course-store.js';
import { courseStore } from './services/courses.js';
import { api } from './services/api.js';
import { taskStore } from './services/tasks.js';
import { initTodo, todoPage, todoAsideCard, todoSettingsPanel, todoDialog, handleTodoClick, handleTodoChange, handleTodoSubmit, handleTodoStorage, handleTodoDialogClose, isTaskDialogOpen, preserveTodoDrafts } from './todo-view.js';

const app = document.querySelector('#app');
let courses = courseStore.getCourses();
let editingCourse = null;
let pendingDataAction = null;
let pendingDataSuccess = '時間割を保存しました。';
let externalChange = false;
const state = { view: 'timetable', layout: 'grid', weekOffset: 0, category: 'all', planPreview: false };
const today = new Date();
const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const dateAt = (day) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + state.weekOffset * 7 + day);
const shortDate = (date) => `${date.getMonth() + 1}/${date.getDate()}`;
let toastTimer;

function notify(message) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 4500);
}

function storageBanner() {
  const issue = courseStore.getStatus().issue;
  if (!issue) return '';
  return `<div class="storage-banner" role="alert">${icon('info')}<p>${html(issue.message)}</p><button class="button secondary" data-action="retry-storage">再読み込み</button>${state.view !== 'settings' ? '<button class="button secondary" data-view="settings">設定を開く</button>' : ''}</div>`;
}

// 編集中のダイアログを残したまま、背面の表示を最新にします。
function renderContent() {
  courses = courseStore.getCourses();
  // 課題画面の未送信の入力（クイック追加・文章入力）は再描画後に復元します。
  preserveTodoDrafts(() => { document.querySelector('#main-content').innerHTML = `${storageBanner()}${currentPage()}`; });
  document.querySelector('#persistence-status').innerHTML = persistenceLabel();
}

function currentPage() {
  return { timetable: timetablePage, todo: todoPage, 'study-plan': studyPlanPage, settings: settingsPage }[state.view]();
}

function persistenceLabel() {
  return `<i></i>${courseStore.getStatus().issue || taskStore.getStatus().issue ? '保存データを確認' : '自動保存'}`;
}

function setCourseError(message) {
  const element = document.querySelector('#course-error');
  element.textContent = message;
  element.hidden = !message;
}

function checkSlot() {
  const form = document.querySelector('#course-form');
  const conflict = findConflict(courseStore.getCourses(), {
    id: editingCourse?.id,
    day: Number(form.elements.day.value),
    period: Number(form.elements.period.value),
  });
  for (const name of ['day', 'period']) {
    form.elements[name].setAttribute('aria-invalid', String(Boolean(conflict)));
    form.elements[name].setAttribute('aria-describedby', 'course-error');
  }
  setCourseError(conflict ? conflictMessage(conflict) : externalChange ? '別のタブで時間割が更新されました。保存時に最新の内容を確認します。' : '');
}

function handleCourseError(error) {
  renderContent();
  setCourseError(error.message);
  document.querySelector('#course-error').scrollIntoView({ block: 'nearest' });
}

function announceCourseChange() {
  // Todo連携用。同じページのモジュールはこのイベントを購読できます。
  window.dispatchEvent(new CustomEvent('campus-planner:courses-changed', { detail: { courses: courseStore.getCourses() } }));
}

function finishCourseChange(message) {
  externalChange = false;
  document.querySelector('#course-dialog').close();
  state.category = 'all';
  shell();
  document.querySelector('#main-content').focus({ preventScroll: true });
  announceCourseChange();
  notify(message);
}

function dataDialog() {
  return `<dialog id="data-dialog" class="course-dialog data-dialog" aria-labelledby="data-dialog-title"><form id="data-form"><div class="dialog-heading"><h2 id="data-dialog-title"></h2><button class="icon-button" type="button" data-action="cancel-data-change" aria-label="閉じる">${icon('close')}</button></div><p id="data-description" class="dialog-description"></p><p id="data-error" class="form-error" role="alert" hidden></p><div class="dialog-actions"><button class="button secondary" type="button" data-action="cancel-data-change">キャンセル</button><button class="button primary" id="confirm-data-change" type="submit">確認して実行</button></div></form></dialog>`;
}

function confirmDataChange(title, message, action, success = '時間割を保存しました。') {
  pendingDataAction = action;
  pendingDataSuccess = success;
  document.querySelector('#data-dialog-title').textContent = title;
  document.querySelector('#data-description').textContent = message;
  document.querySelector('#data-error').hidden = true;
  document.querySelector('#confirm-data-change').disabled = false;
  document.querySelector('#data-dialog').showModal();
  document.querySelector('#data-dialog [data-action="cancel-data-change"]').focus();
}

function exportCourses() {
  try {
    const blob = new Blob([courseStore.exportJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `campus-planner-${courseStore.getStatus().issue ? 'recovery-' : ''}${localDate(new Date())}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('時間割のバックアップをダウンロードしました。');
  } catch (error) { notify(error.message); }
}

async function importCourses(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  try {
    if (file.size > 1024 * 1024) throw new Error('ファイルは1MB以下のJSONを選択してください。');
    const snapshot = parseBackup(await file.text());
    confirmDataChange('時間割を読み込む', `「${file.name}」の${snapshot.courses.length}コマを読み込みます。\n現在の時間割（${courses.length}コマ）は置き換わります。必要なら先にバックアップしてください。`, () => courseStore.replace(snapshot.courses));
  } catch (error) { notify(error.message); }
}

function sidebar() {
  const nav = (view, symbol, label) => `<button class="nav-item ${state.view === view ? 'active' : ''}" data-view="${view}" aria-label="${label}" title="${label}" ${state.view === view ? 'aria-current="page"' : ''}>${icon(symbol)}<span>${label}</span>${state.view === view ? '<span class="nav-dot"></span>' : ''}</button>`;
  return `<aside class="sidebar">
    <a class="brand" href="#timetable" aria-label="Campus Planner ホーム"><span class="brand-mark">${icon('book')}</span><span>Campus<span class="brand-second">Planner<span class="brand-dot">.</span></span></span></a>
    <div class="workspace-label">MY WORKSPACE</div>
    <nav class="navigation" aria-label="メインナビゲーション">
      ${nav('timetable', 'calendar', '時間割')}
      ${nav('todo', 'todo', '課題・Todo')}
      ${nav('study-plan', 'sparkles', 'AI学習計画')}
      <div class="nav-separator"></div>
      ${nav('settings', 'settings', '設定')}
    </nav>
    <div class="sidebar-bottom">
      <div class="semester-note"><span class="small-leaf">${icon('leaf')}</span><span>小さな一歩を、毎日。<small>Make room for what matters.</small></span></div>
      <div class="profile"><span class="avatar">CM</span><span class="profile-copy">CHEN MINGDONG<small>マイワークスペース</small></span><span class="profile-status" title="マイワークスペース"></span></div>
    </div>
  </aside>`;
}

function shell() {
  courses = courseStore.getCourses();
  const titles = { timetable: '時間割', todo: '課題・Todo', 'study-plan': 'AI学習計画', settings: '設定' };
  document.title = `Campus Planner | ${titles[state.view]}`;
  preserveTodoDrafts(() => { app.innerHTML = `${sidebar()}<div class="app-body">
    <header class="topbar"><div class="breadcrumb">マイワークスペース ${icon('chevron')} <span>${titles[state.view]}</span></div><div class="topbar-right"><span class="preview-label" id="persistence-status">${persistenceLabel()}</span><span class="topbar-date">${today.toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' })}</span></div></header>
    <main id="main-content" tabindex="-1">${storageBanner()}${currentPage()}</main>
    <footer class="footer"><span>Campus Planner <span class="footer-dot">·</span> 学びに、ちょうどいい余白を。</span><span>Designed for your campus life ${icon('leaf')}</span></footer>
  </div>${courseDialog()}${todoDialog()}${dataDialog()}`; });
}

function pageHeading(eyebrow, title, description, actions = '') {
  return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${description}</p></div><div class="heading-actions">${actions}</div></div>`;
}

function timetablePage() {
  const stats = getTimetableStats(courses);
  return `${pageHeading('A LITTLE PLAN, A BETTER WEEK', '一週間を、心地よく。', '授業も、自分の時間も。今週の予定をひと目で。', `<label class="semester-select"><span class="sr-only">学期</span><select id="semester"><option>2026年度 後期</option></select>${icon('down')}</label><button class="button primary" data-action="add-course" ${courseStore.getStatus().issue || !stats.freeSlots ? 'disabled' : ''}>${icon('plus')}授業を追加</button>`)}
    <div class="dashboard-layout"><div class="dashboard-primary">
      <section class="overview-strip" aria-label="今週のサマリー">
        <div class="overview-item"><span class="stat-icon sage">${icon('book')}</span><div><span class="stat-label">今週の授業</span><div class="stat-value">${stats.count} <span>コマ</span></div></div><span class="stat-note">${weekdays.length}日間のスケジュール</span></div>
        <div class="overview-item"><span class="stat-icon peach">${icon('clock')}</span><div><span class="stat-label">授業時間</span><div class="stat-value">${stats.hours} <span>時間</span></div></div></div>
        <div class="overview-item"><span class="stat-icon lavender">${icon('leaf')}</span><div><span class="stat-label">空きコマ</span><div class="stat-value">${stats.freeSlots} <span>コマ</span></div></div></div>
      </section>
      <section class="panel timetable-panel" aria-labelledby="timetable-title">
        <div class="panel-heading"><div class="panel-title"><h2 id="timetable-title">週間時間割</h2><span class="subtle-tag">WEEKLY</span></div><div class="view-switch" role="group" aria-label="表示形式"><button class="icon-button ${state.layout === 'grid' ? 'selected' : ''}" data-layout="grid" aria-label="グリッド表示" aria-pressed="${state.layout === 'grid'}">${icon('grid')}</button><button class="icon-button ${state.layout === 'list' ? 'selected' : ''}" data-layout="list" aria-label="リスト表示" aria-pressed="${state.layout === 'list'}">${icon('list')}</button></div></div>
        <div class="calendar-toolbar"><div class="week-control"><div class="week-arrows"><button class="icon-button" data-week="-1" aria-label="前の週">${icon('chevron', 'flip')}</button><button class="icon-button" data-week="1" aria-label="次の週">${icon('chevron')}</button></div><h3>${dateAt(0).getFullYear()}年 ${dateAt(0).getMonth() + 1}月<span class="week-range">${shortDate(dateAt(0))} – ${shortDate(dateAt(weekdays.length - 1))}</span></h3><button class="today-button" data-action="today">今週</button></div><label class="filter-select"><select id="category" aria-label="科目の絞り込み"><option value="all" ${state.category === 'all' ? 'selected' : ''}>すべての科目</option>${courseCategories.map((category) => `<option ${state.category === category ? 'selected' : ''}>${category}</option>`).join('')}</select>${icon('down')}</label></div>
        ${!courses.length && !courseStore.getStatus().issue ? `<div class="timetable-welcome"><span class="welcome-icon">${icon('book')}</span><div><strong>最初の授業を登録しましょう。</strong><p>空きコマをクリックして追加できます。登録した授業は毎週繰り返し表示されます。</p></div><button class="button secondary" data-action="load-sample">サンプル授業を登録</button></div>` : ''}
        <div id="timetable-content">${state.layout === 'grid' ? timetableGrid() : timetableList()}</div>
        <div class="calendar-foot"><div class="legend"><span><i class="legend-dot sage"></i><i class="legend-dot peach"></i><i class="legend-dot blue"></i>授業ごとに色分け</span><span class="legend-empty"><i></i>空きコマ</span></div><span>${icon('info')}授業をクリックして詳細を確認</span></div>
      </section>
      <div class="quiet-note">${icon('info')}<p>毎週同じ曜日・時限に繰り返す時間割です。${courseStore.getStatus().updatedAt ? `最終保存：${html(new Date(courseStore.getStatus().updatedAt).toLocaleString('ja-JP'))}` : '登録した授業はこのブラウザに自動保存されます。'}</p><button class="note-link" data-action="export-courses">バックアップ</button></div>
    </div><aside class="dashboard-aside" aria-label="今日の予定と学習サポート">${todayCard()}${todoAsideCard()}${aiCard()}</aside></div>`;
}

function visibleCourses() {
  return courses.filter((course) => state.category === 'all' || course.category === state.category);
}

function timetableGrid() {
  return `<div class="timetable-scroll"><table class="timetable"><caption class="sr-only">月曜日から日曜日の週間時間割。</caption><thead><tr><th scope="col" class="period-heading">TIME</th>${weekdays.map((day, index) => `<th scope="col" class="${sameDay(dateAt(index), today) ? 'current-day' : ''}"><span class="day-label">${day}<span class="day-english">${weekdayAbbreviations[index]}</span></span><span class="day-number">${dateAt(index).getDate()}</span></th>`).join('')}</tr></thead><tbody>${periods.map((period, index) => `<tr><th scope="row"><span class="period-number">${index + 1}<small>限</small></span><span class="period-time">${period.start}<br><span>${period.end}</span></span></th>${weekdays.map((_, day) => {
    const course = visibleCourses().find((item) => item.day === day && item.period === index);
    const occupied = courses.find((item) => item.day === day && item.period === index);
    return `<td class="${sameDay(dateAt(day), today) ? 'today-cell' : ''}">${course ? `<button class="course-card ${course.color}" data-course="${course.id}"><span class="course-top"><span>${html(course.code || course.category)}</span><i></i></span><strong>${html(course.name)}</strong><span class="course-room">${icon('location')}${html(course.room || '教室未設定')}</span><span class="course-teacher">${html(course.teacher || '担当教員未設定')}</span></button>` : occupied ? `<button class="filtered-slot" data-course="${occupied.id}" aria-label="絞り込み対象外の授業：${html(occupied.name)}"><span>登録済み</span><small>${occupied.category}</small></button>` : `<button class="empty-slot" ${courseStore.getStatus().issue ? 'disabled' : ''} data-day="${day}" data-period="${index}" aria-label="${weekdays[day]}曜${index + 1}限に授業を追加">${icon('plus')}</button>`}</td>`;
  }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function timetableList() {
  return `<div class="course-list">${weekdays.map((day, dayIndex) => `<div class="list-day"><h3>${day}曜日 <span>${shortDate(dateAt(dayIndex))}</span></h3>${visibleCourses().filter((course) => course.day === dayIndex).map((course) => `<button class="list-course" data-course="${course.id}"><span class="list-color ${course.color}"></span><span class="list-course-time">${periods[course.period].start}<small>${course.period + 1}限</small></span><strong>${html(course.name)}</strong><span class="list-room">${html(course.room || '教室未設定')}</span>${icon('chevron')}</button>`).join('') || '<p class="no-courses">該当する授業はありません</p>'}</div>`).join('')}</div>`;
}

function todayCard() {
  const dayIndex = (today.getDay() + 6) % 7;
  const dailyCourses = courses.filter((course) => course.day === dayIndex).sort((a, b) => a.period - b.period);
  return `<section class="panel today-panel"><div class="aside-heading"><h2>今日の予定</h2><span class="date-pill">${shortDate(today)} ${weekdays[dayIndex]}</span></div><p class="aside-subtitle">${dailyCourses.length ? `${dailyCourses.length}つの授業が入っています` : '今日は授業のない一日です'}</p><div class="today-timeline">${dailyCourses.map((course) => `<button class="timeline-course" data-course="${course.id}"><span class="timeline-mark ${course.color}"></span><span class="timeline-content"><span class="timeline-time">${periods[course.period].start} – ${periods[course.period].end}<span>${course.period + 1}限</span></span><strong>${html(course.name)}</strong><span class="timeline-room">${icon('location')}${html(course.room || '教室未設定')}</span></span></button>`).join('') || `<div class="free-day">${icon('leaf')}自分のペースで過ごしましょう。</div>`}</div><div class="today-bottom">${icon('check')}今日も、ひとつずつ。</div></section>`;
}

function aiCard() {
  return `<section class="ai-card"><div class="ai-card-top"><span class="ai-icon">${icon('sparkles')}</span><span class="ai-beta">AI ASSISTANT</span></div><h2>空き時間を、<br>学びの時間に。</h2><p>あなたの時間割に合わせて、<br>無理のない学習計画を。</p><button class="button ai-button" data-view="study-plan">学習計画をつくる ${icon('arrow')}</button><span class="ai-card-note">あなたのペースを、大切に。</span><div class="ai-decoration" aria-hidden="true"><i></i><i></i><i></i></div></section>`;
}

function studyPlanPage() {
  return `${pageHeading('MAKE TIME FOR LEARNING', '学びにも、いいリズムを。', '授業の合間に、あなたらしい学習のペースを。', '<span class="outline-tag">AI 機能は準備中</span>')}
    <div class="plan-layout"><section class="panel plan-settings"><div class="section-heading">${icon('settings')}<h2>計画の条件</h2></div><form id="plan-form"><label class="field">対象の週<input type="date" name="week" value="${localDate(monday)}" required></label><fieldset class="weekday-fieldset"><legend>学習する曜日</legend><div class="weekday-options">${weekdays.map((day, i) => `<label><input type="checkbox" name="days" value="${i}" ${i < 5 ? 'checked' : ''}><span>${day}</span></label>`).join('')}</div></fieldset><div class="form-row"><label class="field">開始時間<input type="time" name="startTime" value="16:30" required></label><label class="field">終了時間<input type="time" name="endTime" value="20:00" required></label></div><label class="field">1日の学習時間<select name="dailyMinutes"><option value="60">1時間くらい</option><option value="90" selected>1時間30分くらい</option><option value="120">2時間くらい</option></select></label><label class="field">学習の希望<textarea name="preferences" rows="3" placeholder="例：金曜日は軽めに。試験勉強を優先したい。"></textarea></label><div class="form-info">${icon('info')}授業・課題と重ならない計画を提案する予定です。</div><button class="button primary full-width" type="submit">${icon('sparkles')}学習計画を生成</button><p class="field-hint centered">プレビュー版ではAPI通信を行いません</p></form></section>
    <section class="panel plan-result"><div class="panel-heading"><div class="panel-title"><h2>今週の学習プラン</h2><span class="subtle-tag">PREVIEW</span></div><span class="result-status">${state.planPreview ? '表示サンプル' : '未生成'}</span></div>${state.planPreview ? planPreview() : `<div class="plan-empty"><div class="plan-illustration" aria-hidden="true"><span class="illustration-orbit"></span><div class="illustration-paper">${icon('sparkles')}<i></i><i></i><i></i><span>${icon('check')}</span></div><span class="illustration-spark">✦</span></div><span class="eyebrow">A PLAN THAT FITS YOUR LIFE</span><h2>ちょうどいい学習計画を、ここに。</h2><p>学習できる曜日と時間を設定して、<br>あなたの一週間に、学びの余白をつくりましょう。</p><div class="plan-steps"><span><b>01</b>条件を設定</span><span class="step-line"></span><span><b>02</b>AIが提案</span><span class="step-line"></span><span><b>03</b>確認して保存</span></div><button class="sample-button" type="button" data-action="show-plan-preview">表示サンプルを見る ${icon('arrow')}</button></div>`}<div class="result-footer">${icon('check')}生成後の計画は、内容を確認・修正してから保存できます。</div></section></div>`;
}

function planPreview() {
  const samples = [
    { day: 0, time: '16:30 – 17:30', title: 'ネットワーク演習の復習', detail: '授業ノートを整理し、理解を深める', color: 'sage', duration: '60分' },
    { day: 1, time: '16:30 – 18:00', title: 'プログラミングの演習', detail: 'サンプルコードの確認と練習問題', color: 'peach', duration: '90分' },
    { day: 2, time: '16:30 – 17:30', title: 'データベースの予習', detail: '次回の講義資料を読み、疑問点をまとめる', color: 'sand', duration: '60分' },
  ];
  return `<div class="sample-plan"><div class="form-info">${icon('info')}表示確認用のサンプルです。入力条件は反映されず、AI生成・重複・締切の検証は行っていません。</div><div class="sample-summary"><span>今週の学習時間<strong>3.5 <small>時間</small></strong></span><span>学習セッション<strong>3 <small>コマ</small></strong></span></div><div class="validation-tags"><span>授業との重複：未検証</span><span>締切：未検証</span></div>${samples.map((sample) => `<article class="plan-session"><div class="session-day">${weekdays[sample.day]}<small>${shortDate(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + sample.day))}</small></div><div class="session-card ${sample.color}"><span class="session-time">${icon('clock')}${sample.time}<span>${sample.duration}</span></span><h3>${sample.title}</h3><p>${sample.detail}</p><button class="session-edit icon-button" data-action="edit-plan-preview" aria-label="${sample.title}の編集">${icon('settings')}</button></div></article>`).join('')}<div class="sample-actions"><button class="sample-button" data-action="hide-plan-preview">空の状態に戻る</button><button class="button primary" data-action="save-plan-preview">${icon('check')}確認して保存</button></div></div>`;
}

function settingsPage() {
  return `${pageHeading('A SPACE THAT WORKS FOR YOU', '学びの環境を、整える。', 'アプリの基本設定と、AI接続の準備状況。')}
    <div class="settings-layout"><section class="panel settings-panel"><div class="section-heading">${icon('calendar')}<h2>基本設定</h2></div><div class="setting-row"><div><strong>表示言語</strong><p>アプリの表示に使う言語</p></div><span class="setting-value">日本語</span></div><div class="setting-row"><div><strong>タイムゾーン</strong><p>授業・締切の日時に適用</p></div><span class="setting-value">Asia/Tokyo</span></div><div class="setting-row"><div><strong>対象学期</strong><p>現在表示している時間割</p></div><span class="setting-value">2026年度 後期</span></div><div class="setting-row"><div><strong>時間割の保存</strong><p>このブラウザに保存 · ${courses.length}コマ登録済み</p></div><span class="status-pill">localStorage · ${courseStore.getStatus().issue ? '要確認' : '有効'}</span></div><div class="backup-controls"><h3>時間割のバックアップ</h3><p>JSONファイルで保存・復元できます。課題やAI計画のデータは含みません（課題は「課題・Todoのデータ」から保存できます）。</p><div class="backup-buttons"><button class="button secondary" data-action="export-courses">${courseStore.getStatus().issue?.code === 'corrupt' ? '元データを保存' : 'ファイルに保存'}</button><button class="button secondary" data-action="import-courses">ファイルを読み込む</button><button class="button danger" data-action="reset-courses">時間割を初期化</button></div><input class="sr-only" type="file" id="import-file" accept=".json,application/json" aria-label="時間割のJSONファイル"></div></section>
    <section class="panel settings-panel"><div class="section-heading">${icon('connection')}<h2>共通API接続</h2><span class="status-pill">未接続</span></div><p class="settings-description">AI学習計画・課題の抽出・タスク分解で共有する接続設定です。</p><div class="connection-flow"><span>${icon('grid')}ブラウザ</span>${icon('arrow')}<span>${icon('connection')}バックエンド</span>${icon('arrow')}<span>${icon('sparkles')}LLM API</span></div><label class="field">接続先のパス<input value="/api" disabled><small class="field-hint">バックエンドの実装時に設定します。</small></label><div class="api-endpoints"><div><code>POST /api/study-plan</code><span>AI学習計画</span></div><div><code>POST /api/tasks/extract</code><span>課題の抽出</span></div><div><code>POST /api/tasks/decompose</code><span>タスク分解</span></div></div><div class="form-info">${icon('info')}APIキーはバックエンドの環境変数で管理します。</div></section>${todoSettingsPanel()}</div>`;
}

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function courseDialog() {
  return `<dialog id="course-dialog" class="course-dialog" aria-labelledby="dialog-title"><form id="course-form"><div class="dialog-heading"><div><span class="eyebrow">YOUR CLASS, YOUR COLOR</span><h2 id="dialog-title">授業を追加</h2></div><button type="button" class="icon-button" data-action="close-dialog" aria-label="閉じる">${icon('close')}</button></div><p class="dialog-description">授業の情報を入力して、時間割を整えましょう。</p><label class="field">授業名 <span class="required-label">必須</span><input name="name" placeholder="例：ネットワーク演習" maxlength="60" required></label><div class="form-row"><label class="field">曜日<select name="day">${weekdays.map((day, i) => `<option value="${i}">${day}曜日</option>`).join('')}</select></label><label class="field">時限<select name="period">${periods.map((period, i) => `<option value="${i}">${i + 1}限 · ${period.start}–${period.end}</option>`).join('')}</select></label></div><div class="form-row"><label class="field">教室<input name="room" placeholder="例：情報棟 302" maxlength="40"></label><label class="field">担当教員<input name="teacher" placeholder="例：田中先生" maxlength="40"></label></div><label class="field">授業コード<input name="code" placeholder="例：NET201（任意）" maxlength="20"></label><label class="field">科目区分<select name="category">${courseCategories.map((category) => `<option>${category}</option>`).join('')}</select></label><fieldset class="color-fieldset"><legend>表示カラー</legend><div class="color-options">${courseColors.map((color, i) => `<label class="color-option ${color}"><input type="radio" name="color" value="${color}" aria-label="${['グリーン', 'ブルー', 'オレンジ', 'パープル', 'イエロー', 'ピンク'][i]}" ${i === 0 ? 'checked' : ''}><span>${icon('check')}</span></label>`).join('')}</div></fieldset><label class="field">メモ<textarea name="notes" maxlength="2000" rows="2" placeholder="持ち物や授業についてのメモ"></textarea></label><div class="form-info">${icon('info')}同じ曜日・時限には1つの授業を登録できます。保存すると、このブラウザに自動保存されます。</div><p id="course-error" class="form-error" role="alert" hidden></p><div id="delete-confirm" class="delete-confirm" hidden><strong>この授業を削除しますか？</strong><p>時間割から削除されます。この操作は取り消せません。</p><div class="dialog-actions"><button type="button" class="button secondary" data-action="cancel-delete">戻る</button><button type="button" class="button danger" data-action="confirm-delete">削除する</button></div></div><div class="dialog-actions" id="course-actions"><button class="button danger" type="button" id="delete-course" data-action="request-delete" hidden>削除</button><button type="button" class="button secondary" data-action="close-dialog">キャンセル</button><button class="button primary" type="submit">保存する ${icon('check')}</button></div></form></dialog>`;
}

function openCourse(courseId, day, period) {
  if (courseStore.getStatus().issue) { notify(courseStore.getStatus().issue.message); return; }
  const dialog = document.querySelector('#course-dialog');
  const form = document.querySelector('#course-form');
  form.reset();
  const course = courses.find((item) => item.id === courseId);
  if (courseId && !course) { notify('授業が見つかりません。最新の時間割を確認してください。'); return; }
  editingCourse = course ? { ...course } : null;
  externalChange = false;
  if (day === undefined) {
    const slot = weekdays.flatMap((_, d) => periods.map((_, p) => ({ day: d, period: p }))).find((slot) => !courses.some((item) => item.day === slot.day && item.period === slot.period));
    if (!course && !slot) { notify('すべてのコマに授業が登録されています。'); return; }
    day = slot?.day ?? 0; period = slot?.period ?? 0;
  }
  setCourseError('');
  document.querySelector('#delete-confirm').hidden = true;
  document.querySelector('#course-actions').hidden = false;
  document.querySelector('#dialog-title').textContent = course ? '授業の詳細・編集' : '授業を追加';
  document.querySelector('#delete-course').hidden = !course;
  const values = course || { day, period };
  for (const [key, value] of Object.entries(values)) {
    if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value;
  }
  dialog.showModal();
  form.elements.name.focus();
  checkSlot();
}

function viewFromHash() {
  const value = location.hash.slice(1);
  state.view = ['timetable', 'todo', 'study-plan', 'settings'].includes(value) ? value : 'timetable';
  shell();
}

document.addEventListener('click', (event) => {
  if (event.target.closest('.skip-link')) {
    event.preventDefault();
    document.querySelector('#main-content').focus();
    return;
  }
  const button = event.target.closest('button');
  if (!button) return;
  if (handleTodoClick(button)) return;
  if (button.dataset.view) {
    location.hash = button.dataset.view;
  } else if (button.dataset.layout) {
    state.layout = button.dataset.layout;
    shell();
    document.querySelector(`[data-layout="${state.layout}"]`).focus({ preventScroll: true });
  } else if (button.dataset.week) {
    const direction = button.dataset.week;
    state.weekOffset += Number(direction);
    shell();
    document.querySelector(`[data-week="${direction}"]`).focus({ preventScroll: true });
  } else if (button.dataset.course) {
    openCourse(button.dataset.course);
  } else if (button.dataset.day !== undefined) {
    openCourse(null, button.dataset.day, button.dataset.period);
  } else if (button.dataset.action === 'add-course') {
    openCourse();
  } else if (button.dataset.action === 'close-dialog') {
    document.querySelector('#course-dialog').close();
  } else if (button.dataset.action === 'today') {
    state.weekOffset = 0;
    shell();
    document.querySelector('[data-action="today"]').focus({ preventScroll: true });
  } else if (button.dataset.action === 'request-delete') {
    document.querySelector('#delete-confirm').hidden = false;
    document.querySelector('#course-actions').hidden = true;
    document.querySelector('[data-action="cancel-delete"]').focus();
  } else if (button.dataset.action === 'cancel-delete') {
    document.querySelector('#delete-confirm').hidden = true;
    document.querySelector('#course-actions').hidden = false;
    document.querySelector('#delete-course').focus();
  } else if (button.dataset.action === 'confirm-delete') {
    try {
      courseStore.remove(editingCourse.id, editingCourse);
      finishCourseChange('授業を削除しました。');
    } catch (error) { handleCourseError(error); }
  } else if (button.dataset.action === 'load-sample') {
    try {
      if (courseStore.getCourses().length) return;
      courseStore.replace(demoCourses); shell(); announceCourseChange(); notify('サンプル授業を登録しました。自由に編集・削除できます。');
    } catch (error) { notify(error.message); }
  } else if (button.dataset.action === 'export-courses') {
    exportCourses();
  } else if (button.dataset.action === 'import-courses') {
    document.querySelector('#import-file').click();
  } else if (button.dataset.action === 'reset-courses') {
    confirmDataChange('時間割を初期化', 'このブラウザの時間割をすべて削除します。必要なら先にバックアップしてください。\n課題・Todo・AI用のデータには影響しません。', () => courseStore.replace([]));
  } else if (button.dataset.action === 'cancel-data-change') {
    document.querySelector('#data-dialog').close();
  } else if (button.dataset.action === 'retry-storage') {
    courseStore.reload(); shell();
  } else if (button.dataset.action === 'show-plan-preview' || button.dataset.action === 'hide-plan-preview') {
    state.planPreview = button.dataset.action === 'show-plan-preview';
    // 結果領域だけを更新し、条件フォームの入力を保持します。
    const holder = document.createElement('div');
    holder.innerHTML = studyPlanPage();
    document.querySelector('.plan-result').replaceWith(holder.querySelector('.plan-result'));
    document.querySelector('.plan-result .sample-button').focus({ preventScroll: true });
  } else if (button.dataset.action === 'edit-plan-preview') {
    notify('計画の編集画面は今後実装予定です。');
  } else if (button.dataset.action === 'save-plan-preview') {
    notify('表示サンプルは保存されません。計画の保存機能は今後実装予定です。');
  }
});

document.addEventListener('change', async (event) => {
  if (await handleTodoChange(event)) return;
  if (event.target.closest('#course-form') && ['day', 'period'].includes(event.target.name)) checkSlot();
  if (event.target.id === 'import-file') await importCourses(event.target);
  if (event.target.id === 'category') {
    state.category = event.target.value;
    shell();
    document.querySelector('#category').focus();
  }
});

document.addEventListener('submit', async (event) => {
  if (await handleTodoSubmit(event)) return;
  if (event.target.id === 'course-form') {
    event.preventDefault();
    try {
      const data = Object.fromEntries(new FormData(event.target));
      const input = { ...data, day: Number(data.day), period: Number(data.period) };
      if (editingCourse) courseStore.update(editingCourse.id, input, editingCourse);
      else courseStore.create(input);
      finishCourseChange(editingCourse ? '授業を更新しました。' : '授業を登録しました。');
    } catch (error) { handleCourseError(error); }
  } else if (event.target.id === 'data-form') {
    event.preventDefault();
    try {
      pendingDataAction?.();
      pendingDataAction = null;
      const success = pendingDataSuccess;
      document.querySelector('#data-dialog').close();
      shell();
      announceCourseChange();
      notify(success);
    } catch (error) {
      document.querySelector('#data-error').hidden = false;
      document.querySelector('#data-error').textContent = error.message;
      if (error.code === 'stale') document.querySelector('#confirm-data-change').disabled = true;
      renderContent();
    }
  } else if (event.target.id === 'plan-form') {
    event.preventDefault();
    const data = new FormData(event.target);
    const input = { ...Object.fromEntries(data), days: data.getAll('days').map(Number) };
    if (!input.days.length) {
      notify('学習する曜日を1つ以上選択してください。');
      return;
    }
    if (input.startTime >= input.endTime) {
      notify('終了時間は開始時間より後に設定してください。');
      return;
    }
    try {
      await api.generateStudyPlan(input);
    } catch (error) {
      notify(error.message);
    }
  }
});

document.addEventListener('input', (event) => {
  if (event.target.name === 'name') event.target.setCustomValidity('');
});

document.addEventListener('close', (event) => {
  if (handleTodoDialogClose(event)) return;
  if (event.target.id === 'course-dialog') editingCourse = null;
  if (event.target.id === 'data-dialog') pendingDataAction = null;
  if (['course-dialog', 'data-dialog'].includes(event.target.id) && externalChange) {
    externalChange = false;
    courseStore.reload();
    shell();
    announceCourseChange();
  }
}, true);

window.addEventListener('storage', (event) => {
  handleTodoStorage(event);
  if (event.key !== COURSE_STORAGE_KEY && event.key !== null) return;
  const message = '別のタブで時間割が更新されました。入力内容は残しています。最新の内容を確認するには、画面を閉じて開き直してください。';
  if (document.querySelector('#course-dialog').open) {
    externalChange = true;
    setCourseError(message);
  } else if (document.querySelector('#data-dialog').open) {
    externalChange = true;
    document.querySelector('#data-error').textContent = message;
    document.querySelector('#data-error').hidden = false;
    document.querySelector('#confirm-data-change').disabled = true;
  } else {
    courseStore.reload();
    // 課題の入力中はダイアログを残し、背面だけを更新します。
    if (isTaskDialogOpen()) renderContent(); else shell();
    announceCourseChange();
  }
});

window.addEventListener('hashchange', () => {
  viewFromHash();
  document.querySelector('#main-content').focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
});
initTodo({ notify, rerender: shell, renderContent, confirmDataChange, getCourses: () => courseStore.getCourses() });
viewFromHash();
