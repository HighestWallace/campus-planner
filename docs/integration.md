# 协作预留与课程数据约定

当前只完成メンバーA可独立开发的非AI课程管理。Todo、AI、后端和联合业务逻辑保持预留。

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

Todo后续可通过 `courseId` 引用该ID。课程删除时**不会级联删除任务**；队友模块应保留任务，并对不存在的课程ID提供“关联课程已删除”或重新选择课程的处理。课题归属、同科目多个授课时段的聚合规则、联合JSON结构留待双方确认。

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
- `extractTask(input)`、`decomposeTask(input)`：メンバーB后续使用。

设置页列出的 `/api/study-plan`、`/api/tasks/extract`、`/api/tasks/decompose` 是拟定路径。请求／响应JSON、错误结构、课题及计划验证规则，以及后端是否获准使用，留待双方和老师确认。API密钥不得放入浏览器或localStorage。
