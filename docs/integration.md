# 协作预留与课程数据约定

当前已完成メンバーA的非AI课程管理与メンバーB的非AI课题・Todo管理，并已整合在同一页面。AI、后端保持预留。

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
  period: 1,                // 第一时限=0，第五时限=4
  room: '情報棟 302',         // 最多40字符
  teacher: '田中先生',        // 最多40字符
  color: 'sage',            // sage/blue/peach/lavender/sand/rose
  category: '専門科目',       // 専門科目/基礎科目/共通科目
  code: 'NET201',            // 可选，最多20字符，不作为主键
  notes: 'PCを持参'           // 可选，最多2000字符
}
```

一个记录代表每周重复的一个授课时段；同一科目在不同日／时限上有不同ID。编辑保留ID，新建生成UUID，导入保留文件中的ID。同一曜日、时限仅允许一条记录，JSON导入同样检查重复。

课题通过 `courseId` 引用该ID。课程删除时**不会级联删除任务**；课题模块保留任务，显示“授業削除済み”，并可在编辑时重新选择课程。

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
  completed: false,
  completedAt: null,            // 完成时的ISO时间，未完成为null
  createdAt: 'ISO 8601'
}
```

课题只使用 `campus-planner.tasks.v1`：`{ schemaVersion: 1, kind: 'tasks', tasks: [], updatedAt }`，上限500件。读取请使用 `src/services/tasks.js` 的 `taskStore.getTasks()`（返回独立快照），不要直接改写存储。

## 存储隔离

课程只使用 `campus-planner.courses.v1`：

```js
{ schemaVersion: 1, courses: [], updatedAt: 'ISO 8601 timestamp 或 null' }
```

课程模块不会使用 `localStorage.clear()`，也不会操作其他key。Todo、子任务和AI计划应使用各自的命名key。未确定联合迁移方案前，不要直接改写课程存储；应通过课程服务读取。

`courseStore.getStatus()` 返回 `{ updatedAt, issue }`，问题分为无法访问和数据损坏。普通保存出错不会把未保存的内容写入内存，UI也不会显示保存成功；损坏数据需备份后显式恢复或清空。跨标签页采用保存前版本检查，避免无提示覆盖其他标签页的修改；localStorage不提供多人协作或服务器同步。

## AI接口预留

`src/services/api.js` 保留三项函数，目前仅抛出“准备中”提示，不连接外部服务：

- `generateStudyPlan(input)`：メンバーA后续使用。
- `extractTask(input)`：课题页已调用，传入 `{ text, courses: [{ id, name }], today: 'YYYY-MM-DD' }`；期望返回可直接填入课题对话框的部分课题字段（`title`、`courseId`、`dueDate`、`dueTime`、`priority`、`notes`），用户确认后才保存。
- `decomposeTask(input)`：メンバーB后续使用，子任务结构待定。

设置页列出的 `/api/study-plan`、`/api/tasks/extract`、`/api/tasks/decompose` 是拟定路径。请求／响应JSON、错误结构、课题及计划验证规则，以及后端是否获准使用，留待双方和老师确认。API密钥不得放入浏览器或localStorage。
