import { icon } from './components/icons.js';
import { courses, periods, weekdays, courseColors } from './data/demo.js';
import { api } from './services/api.js';

const app = document.querySelector('#app');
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

function sidebar() {
  const nav = (view, symbol, label) => `<button class="nav-item ${state.view === view ? 'active' : ''}" data-view="${view}" aria-label="${label}" title="${label}" ${state.view === view ? 'aria-current="page"' : ''}>${icon(symbol)}<span>${label}</span>${state.view === view ? '<span class="nav-dot"></span>' : ''}</button>`;
  return `<aside class="sidebar">
    <a class="brand" href="#timetable" aria-label="Campus Planner ホーム"><span class="brand-mark">${icon('book')}</span><span>Campus<span class="brand-second">Planner<span class="brand-dot">.</span></span></span></a>
    <div class="workspace-label">MY WORKSPACE</div>
    <nav class="navigation" aria-label="メインナビゲーション">
      ${nav('timetable', 'calendar', '時間割')}
      <button class="nav-item unavailable" disabled aria-label="課題・Todo · 準備中" title="メンバーBの担当画面です">${icon('todo')}<span>課題・Todo</span><span class="soon-tag">準備中</span></button>
      ${nav('study-plan', 'sparkles', 'AI学習計画')}
      <div class="nav-separator"></div>
      ${nav('settings', 'settings', '設定')}
    </nav>
    <div class="sidebar-bottom">
      <div class="semester-note"><span class="small-leaf">${icon('leaf')}</span><span>小さな一歩を、毎日。<small>Make room for what matters.</small></span></div>
      <div class="profile"><span class="avatar">CM</span><span class="profile-copy">CHEN MINGDONG<small>マイワークスペース</small></span><span class="profile-status" title="UIプレビュー"></span></div>
    </div>
  </aside>`;
}

function shell() {
  const titles = { timetable: '時間割', 'study-plan': 'AI学習計画', settings: '設定' };
  document.title = `Campus Planner | ${titles[state.view]}`;
  app.innerHTML = `${sidebar()}<div class="app-body">
    <header class="topbar"><div class="breadcrumb">マイワークスペース ${icon('chevron')} <span>${titles[state.view]}</span></div><div class="topbar-right"><span class="preview-label"><i></i> UI プレビュー</span><span class="topbar-date">${today.toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' })}</span></div></header>
    <main id="main-content" tabindex="-1">${state.view === 'timetable' ? timetablePage() : state.view === 'study-plan' ? studyPlanPage() : settingsPage()}</main>
    <footer class="footer"><span>Campus Planner <span class="footer-dot">·</span> 学びに、ちょうどいい余白を。</span><span>Designed for your campus life ${icon('leaf')}</span></footer>
  </div>${courseDialog()}`;
}

function pageHeading(eyebrow, title, description, actions = '') {
  return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${description}</p></div><div class="heading-actions">${actions}</div></div>`;
}

function timetablePage() {
  return `${pageHeading('A LITTLE PLAN, A BETTER WEEK', '一週間を、心地よく。', '授業も、自分の時間も。今週の予定をひと目で。', `<label class="semester-select"><span class="sr-only">学期</span><select id="semester"><option>2026年度 後期</option></select>${icon('down')}</label><button class="button primary" data-action="add-course">${icon('plus')}授業を追加</button>`)}
    <div class="dashboard-layout"><div class="dashboard-primary">
      <section class="overview-strip" aria-label="今週のサマリー">
        <div class="overview-item"><span class="stat-icon sage">${icon('book')}</span><div><span class="stat-label">今週の授業</span><div class="stat-value">${courses.length} <span>コマ</span></div></div><span class="stat-note">5日間のスケジュール</span></div>
        <div class="overview-item"><span class="stat-icon peach">${icon('clock')}</span><div><span class="stat-label">授業時間</span><div class="stat-value">${courses.length * 1.5} <span>時間</span></div></div></div>
        <div class="overview-item"><span class="stat-icon lavender">${icon('leaf')}</span><div><span class="stat-label">空きコマ</span><div class="stat-value">${weekdays.length * periods.length - courses.length} <span>コマ</span></div></div></div>
      </section>
      <section class="panel timetable-panel" aria-labelledby="timetable-title">
        <div class="panel-heading"><div class="panel-title"><h2 id="timetable-title">週間時間割</h2><span class="subtle-tag">WEEKLY</span></div><div class="view-switch" role="group" aria-label="表示形式"><button class="icon-button ${state.layout === 'grid' ? 'selected' : ''}" data-layout="grid" aria-label="グリッド表示" aria-pressed="${state.layout === 'grid'}">${icon('grid')}</button><button class="icon-button ${state.layout === 'list' ? 'selected' : ''}" data-layout="list" aria-label="リスト表示" aria-pressed="${state.layout === 'list'}">${icon('list')}</button></div></div>
        <div class="calendar-toolbar"><div class="week-control"><div class="week-arrows"><button class="icon-button" data-week="-1" aria-label="前の週">${icon('chevron', 'flip')}</button><button class="icon-button" data-week="1" aria-label="次の週">${icon('chevron')}</button></div><h3>${dateAt(0).getFullYear()}年 ${dateAt(0).getMonth() + 1}月<span class="week-range">${shortDate(dateAt(0))} – ${shortDate(dateAt(4))}</span></h3><button class="today-button" data-action="today">今週</button></div><label class="filter-select"><select id="category" aria-label="科目の絞り込み"><option value="all" ${state.category === 'all' ? 'selected' : ''}>すべての科目</option>${['専門科目', '基礎科目', '共通科目'].map((category) => `<option ${state.category === category ? 'selected' : ''}>${category}</option>`).join('')}</select>${icon('down')}</label></div>
        <div id="timetable-content">${state.layout === 'grid' ? timetableGrid() : timetableList()}</div>
        <div class="calendar-foot"><div class="legend"><span><i class="legend-dot sage"></i><i class="legend-dot peach"></i><i class="legend-dot blue"></i>授業ごとに色分け</span><span class="legend-empty"><i></i>空きコマ</span></div><span>${icon('info')}授業をクリックして詳細を確認</span></div>
      </section>
      <div class="quiet-note">${icon('info')}<p>サンプルの時間割を表示しています。授業の保存・重複チェックは今後実装予定です。</p><span class="outline-tag">DEMO DATA</span></div>
    </div><aside class="dashboard-aside" aria-label="今日の予定と学習サポート">${todayCard()}${aiCard()}${todoCard()}</aside></div>`;
}

function visibleCourses() {
  return courses.filter((course) => state.category === 'all' || course.category === state.category);
}

function timetableGrid() {
  return `<div class="timetable-scroll"><table class="timetable"><caption class="sr-only">月曜日から金曜日の週間時間割。サンプルデータ。</caption><thead><tr><th scope="col" class="period-heading">TIME</th>${weekdays.map((day, index) => `<th scope="col" class="${sameDay(dateAt(index), today) ? 'current-day' : ''}"><span class="day-label">${day}<span class="day-english">${['MON', 'TUE', 'WED', 'THU', 'FRI'][index]}</span></span><span class="day-number">${dateAt(index).getDate()}</span></th>`).join('')}</tr></thead><tbody>${periods.map((period, index) => `<tr><th scope="row"><span class="period-number">${index + 1}<small>限</small></span><span class="period-time">${period.start}<br><span>${period.end}</span></span></th>${weekdays.map((_, day) => {
    const course = visibleCourses().find((item) => item.day === day && item.period === index);
    return `<td class="${sameDay(dateAt(day), today) ? 'today-cell' : ''}">${course ? `<button class="course-card ${course.color}" data-course="${course.id}"><span class="course-top"><span>${course.code}</span><i></i></span><strong>${course.name}</strong><span class="course-room">${icon('location')}${course.room}</span><span class="course-teacher">${course.teacher}</span></button>` : `<button class="empty-slot" data-day="${day}" data-period="${index}" aria-label="${weekdays[day]}曜${index + 1}限に授業を追加">${icon('plus')}</button>`}</td>`;
  }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function timetableList() {
  return `<div class="course-list">${weekdays.map((day, dayIndex) => `<div class="list-day"><h3>${day}曜日 <span>${shortDate(dateAt(dayIndex))}</span></h3>${visibleCourses().filter((course) => course.day === dayIndex).map((course) => `<button class="list-course" data-course="${course.id}"><span class="list-color ${course.color}"></span><span class="list-course-time">${periods[course.period].start}<small>${course.period + 1}限</small></span><strong>${course.name}</strong><span class="list-room">${course.room}</span>${icon('chevron')}</button>`).join('') || '<p class="no-courses">該当する授業はありません</p>'}</div>`).join('')}</div>`;
}

function todayCard() {
  const dayIndex = (today.getDay() + 6) % 7;
  const dailyCourses = courses.filter((course) => course.day === dayIndex).sort((a, b) => a.period - b.period);
  return `<section class="panel today-panel"><div class="aside-heading"><h2>今日の予定</h2><span class="date-pill">${shortDate(today)} ${['月', '火', '水', '木', '金', '土', '日'][dayIndex]}</span></div><p class="aside-subtitle">${dailyCourses.length ? `${dailyCourses.length}つの授業が入っています` : '今日は授業のない一日です'}</p><div class="today-timeline">${dailyCourses.map((course) => `<button class="timeline-course" data-course="${course.id}"><span class="timeline-mark ${course.color}"></span><span class="timeline-content"><span class="timeline-time">${periods[course.period].start} – ${periods[course.period].end}<span>${course.period + 1}限</span></span><strong>${course.name}</strong><span class="timeline-room">${icon('location')}${course.room}</span></span></button>`).join('') || `<div class="free-day">${icon('leaf')}自分のペースで過ごしましょう。</div>`}</div><div class="today-bottom">${icon('check')}今日も、ひとつずつ。</div></section>`;
}

function aiCard() {
  return `<section class="ai-card"><div class="ai-card-top"><span class="ai-icon">${icon('sparkles')}</span><span class="ai-beta">AI ASSISTANT</span></div><h2>空き時間を、<br>学びの時間に。</h2><p>あなたの時間割に合わせて、<br>無理のない学習計画を。</p><button class="button ai-button" data-view="study-plan">学習計画をつくる ${icon('arrow')}</button><span class="ai-card-note">あなたのペースを、大切に。</span><div class="ai-decoration" aria-hidden="true"><i></i><i></i><i></i></div></section>`;
}

function todoCard() {
  return `<section class="todo-placeholder"><div class="aside-heading"><h2>${icon('todo')}課題・Todo</h2><span class="outline-tag">COMING SOON</span></div><p>授業と課題を、ひとつにつなぐ。<br>このスペースに課題が表示されます。</p><span class="integration-note"><i></i>メンバーBの画面と連携予定</span></section>`;
}

function studyPlanPage() {
  return `${pageHeading('MAKE TIME FOR LEARNING', '学びにも、いいリズムを。', '授業の合間に、あなたらしい学習のペースを。', '<span class="outline-tag">AI 機能は準備中</span>')}
    <div class="plan-layout"><section class="panel plan-settings"><div class="section-heading">${icon('settings')}<h2>計画の条件</h2></div><form id="plan-form"><label class="field">対象の週<input type="date" name="week" value="${localDate(monday)}" required></label><fieldset class="weekday-fieldset"><legend>学習する曜日</legend><div class="weekday-options">${['月', '火', '水', '木', '金', '土', '日'].map((day, i) => `<label><input type="checkbox" name="days" value="${i}" ${i < 5 ? 'checked' : ''}><span>${day}</span></label>`).join('')}</div></fieldset><div class="form-row"><label class="field">開始時間<input type="time" name="startTime" value="16:30" required></label><label class="field">終了時間<input type="time" name="endTime" value="20:00" required></label></div><label class="field">1日の学習時間<select name="dailyMinutes"><option value="60">1時間くらい</option><option value="90" selected>1時間30分くらい</option><option value="120">2時間くらい</option></select></label><label class="field">学習の希望<textarea name="preferences" rows="3" placeholder="例：金曜日は軽めに。試験勉強を優先したい。"></textarea></label><div class="form-info">${icon('info')}授業・課題と重ならない計画を提案する予定です。</div><button class="button primary full-width" type="submit">${icon('sparkles')}学習計画を生成</button><p class="field-hint centered">プレビュー版ではAPI通信を行いません</p></form></section>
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
    <div class="settings-layout"><section class="panel settings-panel"><div class="section-heading">${icon('calendar')}<h2>基本設定</h2></div><div class="setting-row"><div><strong>表示言語</strong><p>アプリの表示に使う言語</p></div><span class="setting-value">日本語</span></div><div class="setting-row"><div><strong>タイムゾーン</strong><p>授業・締切の日時に適用</p></div><span class="setting-value">Asia/Tokyo</span></div><div class="setting-row"><div><strong>対象学期</strong><p>現在表示している時間割</p></div><span class="setting-value">2026年度 後期</span></div><div class="setting-row"><div><strong>データの保存</strong><p>授業・課題・確定した学習計画</p></div><span class="status-pill">localStorage · 実装予定</span></div></section>
    <section class="panel settings-panel"><div class="section-heading">${icon('connection')}<h2>共通API接続</h2><span class="status-pill">未接続</span></div><p class="settings-description">AI学習計画・課題の抽出・タスク分解で共有する接続設定です。</p><div class="connection-flow"><span>${icon('grid')}ブラウザ</span>${icon('arrow')}<span>${icon('connection')}バックエンド</span>${icon('arrow')}<span>${icon('sparkles')}LLM API</span></div><label class="field">接続先のパス<input value="/api" disabled><small class="field-hint">バックエンドの実装時に設定します。</small></label><div class="api-endpoints"><div><code>POST /api/study-plan</code><span>AI学習計画</span></div><div><code>POST /api/tasks/extract</code><span>課題の抽出</span></div><div><code>POST /api/tasks/decompose</code><span>タスク分解</span></div></div><div class="form-info">${icon('info')}APIキーはバックエンドの環境変数で管理します。</div></section></div>`;
}

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function courseDialog() {
  return `<dialog id="course-dialog" class="course-dialog" aria-labelledby="dialog-title"><form id="course-form"><div class="dialog-heading"><div><span class="eyebrow">YOUR CLASS, YOUR COLOR</span><h2 id="dialog-title">授業を追加</h2></div><button type="button" class="icon-button" data-action="close-dialog" aria-label="閉じる">${icon('close')}</button></div><p class="dialog-description">授業の情報を入力して、時間割を整えましょう。</p><label class="field">授業名 <span class="required-label">必須</span><input name="name" placeholder="例：ネットワーク演習" maxlength="60" required></label><div class="form-row"><label class="field">曜日<select name="day">${weekdays.map((day, i) => `<option value="${i}">${day}曜日</option>`).join('')}</select></label><label class="field">時限<select name="period">${periods.map((period, i) => `<option value="${i}">${i + 1}限 · ${period.start}–${period.end}</option>`).join('')}</select></label></div><div class="form-row"><label class="field">教室<input name="room" placeholder="例：情報棟 302" maxlength="40"></label><label class="field">担当教員<input name="teacher" placeholder="例：田中先生" maxlength="40"></label></div><label class="field">科目区分<select name="category"><option>専門科目</option><option>基礎科目</option><option>共通科目</option></select></label><fieldset class="color-fieldset"><legend>表示カラー</legend><div class="color-options">${courseColors.map((color, i) => `<label class="color-option ${color}"><input type="radio" name="color" value="${color}" aria-label="${['グリーン', 'ブルー', 'オレンジ', 'パープル', 'イエロー', 'ピンク'][i]}" ${i === 0 ? 'checked' : ''}><span>${icon('check')}</span></label>`).join('')}</div></fieldset><label class="field">メモ<textarea name="notes" rows="2" placeholder="持ち物や授業についてのメモ"></textarea></label><div class="form-info">${icon('info')}入力画面のプレビューです。内容の保存・削除・重複チェックは準備中です。</div><div class="dialog-actions"><button class="button danger" type="button" id="delete-course" data-action="delete-preview" hidden>削除</button><button type="button" class="button secondary" data-action="close-dialog">キャンセル</button><button class="button primary" type="submit">入力内容を確認 ${icon('check')}</button></div></form></dialog>`;
}

function openCourse(courseId, day = 0, period = 0) {
  const dialog = document.querySelector('#course-dialog');
  const form = document.querySelector('#course-form');
  form.reset();
  const course = courses.find((item) => item.id === courseId);
  document.querySelector('#dialog-title').textContent = course ? '授業の詳細・編集' : '授業を追加';
  document.querySelector('#delete-course').hidden = !course;
  const values = course || { day, period };
  for (const [key, value] of Object.entries(values)) {
    if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value;
  }
  dialog.showModal();
}

function viewFromHash() {
  const value = location.hash.slice(1);
  state.view = ['timetable', 'study-plan', 'settings'].includes(value) ? value : 'timetable';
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
  } else if (button.dataset.action === 'delete-preview') {
    notify('プレビュー版です。授業の削除機能は今後実装予定です。');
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

document.addEventListener('change', (event) => {
  if (event.target.id === 'category') {
    state.category = event.target.value;
    shell();
    document.querySelector('#category').focus();
  }
});

document.addEventListener('submit', async (event) => {
  if (event.target.id === 'course-form') {
    event.preventDefault();
    const name = new FormData(event.target).get('name').trim();
    if (!name) {
      event.target.elements.name.setCustomValidity('授業名を入力してください。');
      event.target.elements.name.reportValidity();
      return;
    }
    notify(`「${name}」の入力を確認しました。プレビュー版のため保存されません。`);
    document.querySelector('#course-dialog').close();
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

window.addEventListener('hashchange', () => {
  viewFromHash();
  document.querySelector('#main-content').focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
});
viewFromHash();
