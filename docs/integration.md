# 协作预留与课程数据约定

当前已完成メンバーA的课程管理与学习计划、メンバーB的课题・Todo管理，并已整合在同一页面。学习计划和 Todo 的 AI 功能（自然语言添加课题、任务拆分）都已接入前端 DeepSeek 调用。

## 获取课程

浏览器模块可复用同一实例，避免维护另一份课程副本：

```js
import { courseStore } from './services/courses.js';

const courses = courseStore.getCourses(); // 返回独立快照，修改快照不会改变原数据
```

以上导入路径以 `src/` 下的文件为例。模块初始化时会恢复课程数据；请先检查 `courseStore.getStatus().issue`，存在问题时不要把空数组当作用户真实的空课表。

```js
window.addEventListener('campus-planner:courses-changed', (event) => {
  const courses = event.detail.courses;
  // 后续：更新Todo课程选择器或处理被删除的课程ID。
});
```

应用内课程保存、删除、导入、清空及另一标签页的变更，会更新课程服务并发布该事件。编辑对话框打开时，跨标签页更新暂缓到保存校验或关闭对话框，避免覆盖用户正在输入的内容。

## 课程结构

```js
{
  id: '稳定的UUID或导入ID',
  name: 'ネットワーク演習',  // 必填，最多60字符
  day: 0,                   // 周一=0，周六=5，周日=6
  startTime: '10:40',       // HH:MM，精确到分钟
  endTime: '12:10',         // 同一天内，晚于开始时间
  room: '情報棟 302',         // 最多40字符
  teacher: '田中先生',        // 最多40字符
  color: 'sage',            // sage/blue/peach/lavender/sand/rose
  category: '専門科目',       // 専門科目/基礎科目/共通科目
  code: 'NET201',            // 可选，最多20字符，不作为主键
  notes: 'PCを持参'           // 可选，最多2000字符
}
```

一个记录代表每周重复的一个授课时段；同一科目在不同日期或时刻有不同 ID。编辑保留 ID，新建生成 UUID，导入保留文件中的 ID。同一天的授课时间不能重叠。读取旧版课表时会把课节编号转换为原有的开始／结束时刻。

课题通过 `courseId` 引用该ID。课程删除时**不会级联删除任务**；课题模块保留任务。读取时用 `resolveTaskCourse(task, courses)`（`task-store.js`）判断关联课程：`courseId` 的时段还在就用它；不在时用课题的 `courseName` 快照在当前课表中找同名科目，只要还有任意一个时段，就视为课程还在，正常显示，颜色和 ID 取该科目当前的第一个时段（曜日・开始时刻顺）；只有整个科目都不在时才显示“授業削除済み”，并可在编辑时重新选择课程。这只是读取时的解析，不改写已保存的 `courseId`；用户打开课题并保存时，才会写入当前选中时段的 ID。

同科目多个授课时段的聚合规则（当前实现）：授业名＋授业代码相同的记录在课程选择器和筛选中合并为一个选项；保存时 `courseId` 记录该科目第一个时段的ID（若课题原本关联的是同组其他时段，则保持原ID）。

## 课题结构

```js
{
  id: 'UUID',
  title: 'レポート第3回',        // 必填，最多80字符
  courseId: 'c1',               // 关联课程ID；空字符串＝不关联课程的Todo
  courseName: 'ネットワーク演習', // 保存时的课程名快照，课程被删除后用于显示
  dueDate: '2026-11-13',        // 可选，YYYY-MM-DD
  dueTime: '17:00',             // 可选，HH:MM；需同时有dueDate；为空时视为当天23:59截止
  priority: 'normal',           // high/normal/low
  notes: '',                    // 可选，最多2000字符
  subtasks: [                   // 子任务，最多20件；随课题一起保存、备份和删除
    { id: 'UUID', title: '資料を集める', minutes: 45, done: false }, // minutes：1〜1440的整数或null
  ],
  completed: false,
  completedAt: null,            // 完成时的ISO时间，未完成为null
  createdAt: 'ISO 8601'
}
```

课题只使用 `campus-planner.tasks.v1`：`{ schemaVersion: 2, kind: 'tasks', tasks: [], updatedAt }`，上限500件。读取请使用 `src/services/tasks.js` 的 `taskStore.getTasks()`（返回独立快照），不要直接改写存储。

- v2 新增 `subtasks`。v1 的保存数据和备份仍可读取（视为 `subtasks: []`），下次保存时写成 v2。旧版页面读到 v2 数据会按“数据异常”处理、不会覆盖，刷新页面即可加载新版。
- 子任务放在课题内部而不是单独的 key，这样删除课题、备份和恢复时不会出现孤立的子任务，多标签页冲突检查也只需一处。
- 学习计划的预计耗时初始值由 `defaultEstimateMinutes(task)`（`study-plan.js`）决定：有子任务时取未完成子任务的分钟合计（`subtaskSummary(task).remainingMinutes`，上限 10080），没有子任务或都没填分钟时为 60 分钟。用户在学习计划里改过、或该周已保存的估时优先。

## 存储隔离

课程只使用 `campus-planner.courses.v1`：

```js
{ schemaVersion: 2, courses: [], updatedAt: 'ISO 8601 timestamp 或 null' }
```

课程模块不会使用 `localStorage.clear()`，也不会操作其他key。Todo、子任务和AI计划应使用各自的命名key。未确定联合迁移方案前，不要直接改写课程存储；应通过课程服务读取。

`courseStore.getStatus()` 返回 `{ updatedAt, issue }`，问题分为无法访问和数据损坏。普通保存出错不会把未保存的内容写入内存，UI也不会显示保存成功；损坏数据需备份后显式恢复或清空。跨标签页采用保存前版本检查，避免无提示覆盖其他标签页的修改；localStorage不提供多人协作或服务器同步。

## 共用 DeepSeek 接口

`src/services/api.js` 的 `requestDeepSeekJSON(instructions, input)` 从浏览器调用 DeepSeek Chat Completions，统一处理鉴权、超时、HTTP 错误和 JSON 解析。显示给用户的报错统一使用 `AI_ERRORS`（`api.js` 导出）里的文案，界面上不出现 AI 服务商名称；接口返回的详细错误不显示在界面上，只在去掉密钥后输出到浏览器控制台（`console.warn`）。课题和学习计划使用同一套文案，新增的 AI 功能也请使用它。业务函数负责验证各自的返回结构。在本地回环地址运行时，每次请求都会自动读取项目根目录的 `deepseek.local.json`，密钥只在请求时保留在内存中。静态服务器会提供该文件，启动时必须绑定 `127.0.0.1`，不要把含该文件的目录部署到线上。请求固定使用 `deepseek-flash`（V4.1 Flash），45 秒超时。

- `generateStudyPlan(input)` 已接入。返回 `{ tasks: [{ task, title }], dayOrder: [], blockedTimes: [{ day, startTime, endTime }] }`，其中 `task` 是本次请求里的课题编号，从 1 开始。星期编号从 0（周一）到 6（周日），时刻使用 HH:MM。浏览器在排程和保存时避开 blockedTimes。
- `extractTask(input)` 已接入（B）。输入由 `src/services/task-ai.js` 的 `buildExtractInput` 生成：`{ text, today, calendar: [{ date, weekday }]（今天起21天）, courses: [{ id, name, slots: [{ day, startTime, endTime }] }] }`。同科目多时段合并为一项，`id` 用第一个时段。返回 `{ title, courseId, dueDate, dueTime, priority, notes, uncertain: [{ field, reason }] }`，由 `normalizeExtraction` 校验：不在课表里的 courseId、格式错误的日期／时刻会被丢弃并标为需确认；早于今天的截止日、只有时刻没有日期也会标出。结果只填入课题对话框，用户确认后才保存；请求失败时以原文作为标题打开对话框。
- `decomposeTask(input)` 已接入（B），语义是「重新分解＋整表替换」。输入由 `buildDecomposeInput` 生成：`{ title, courseName, dueDate, dueTime, notes, today, existing: [{ title, minutes, done }] }`（existing 为当前的子任务）。AI 返回分解后的**完整列表** `{ subtasks: [{ title, minutes }] }`，提示词要求保留的作业沿用 existing 里的原名、完成的作业必须保留。客户端用 `reconcileSubtasks` 整体替换当前列表：名称匹配的旧项继承 id、完成状态和用户填写的分钟数；未出现在结果里的未完成项删除；新项以未完成追加；合计最多20件。名称匹配前做轻量归一化（`subtaskKey`：NFKC、去空白、去结尾标点）。AI 把已完成的作业换了说法时，旧的已完成项仍保留在列表前面，避免完成记录丢失。替换后可点「元に戻す」恢复；结果只在对话框中，保存课题时才写入。
- B 的两个请求都使用 `reasoningEffort: 'low'`。发送内容：文章原文、课程名和上课时间；或课题名、课程名、截止、备注和已有子任务名。

学习计划按周一日期保存在 `campus-planner.study-plan.v1.YYYY-MM-DD`，与课表和 Todo 的存储独立。
