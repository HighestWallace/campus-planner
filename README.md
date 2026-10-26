# Campus Planner · UI 框架

基于分工中 **CHEN MINGDONG / メンバーA** 的负责范围搭建，使用原生 HTML、CSS、JavaScript，无需安装依赖。

## 本地预览

在项目目录执行：

```sh
python3 -m http.server 5173 --bind 127.0.0.1
```

浏览器打开 <http://127.0.0.1:5173>。JavaScript 使用 ES modules，需要通过本地 HTTP 服务访问。

## 当前包含

- 周课表：工作日 × 5 时限、课程配色、周切换、科目筛选、网格/列表切换。
- 课程弹窗：新增入口、详情/编辑布局、字段、颜色选择、输入检查。
- AI 学习计划：可用曜日/时段、每日学时、偏好输入、空状态与计划结果示例，预留确认和保存入口。
- 设置：基本信息、共通 API 接口规划和连接状态。
- 桌面侧栏、手机底部导航、可横向滚动的课表、键盘操作与对话框。
- Todo 入口和整合区域，保留给メンバーB接入。

当前课程为明确标注的演示数据；课程新增、编辑、删除、重叠检查、localStorage 持久化与 AI 通信均尚未实现。课程表单仅确认输入，不修改数据。每周展示相同的学期课表示例。

## 文件与接入点

```text
index.html                  页面入口
assets/favicon.svg          应用图标
src/styles.css              共通样式与响应式布局
src/app.js                  应用框架、路由、视图与 UI 交互
src/components/icons.js     共通 SVG 图标
src/data/demo.js             演示课程、时限与颜色
src/services/api.js          共通 API 接口占位
```

页面路由：`#timetable`、`#study-plan`、`#settings`。

课程结构：`{ id, name, day, period, room, teacher, color, category, code }`，其中 `day` 为周一开始的 0–4，`period` 为 0–4。

API 模块预留 `generateStudyPlan(input)`、`extractTask(input)`、`decomposeTask(input)`。目前会抛出可读的“准备中”提示，不发起网络请求。设置中的路径是拟定契约，待后端实现时统一确认。API 密钥由后端管理。

下一步可分别接入课程数据层、重叠检查、Todo 数据以及 Node.js / Express 后端。
