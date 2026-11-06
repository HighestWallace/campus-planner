# Campus Planner

大学生向けの時間割・課題／Todo管理アプリ。原生 HTML、CSS、JavaScript，无运行时依赖。

当前已完成 **CHEN MINGDONG / メンバーA 的非 AI 时间割功能**。AI、Todo 及双方整合保留入口，尚未接入。

## 本地运行

```sh
python3 -m http.server 5173 --bind 127.0.0.1
```

打开 <http://127.0.0.1:5173>。页面使用 ES modules，需要 HTTP 服务。初次访问为空课表，可自行添加课程，或主动选择“サンプル授業を登録”。

## 已完成

- 课程新增、编辑、删除；支持名称、曜日、时限、教室、教师、课程代码、类别、颜色和备注。
- 周一到周日、每天五时限的课表；周切换、颜色区分、科目筛选、网格／列表视图。
- 同一曜日、时限的课程冲突提示与保存拦截；编辑自身课程不会误报冲突。
- localStorage 自动保存、刷新恢复，以及课程数、学时、空闲时限、今日课程的同步更新。
- JSON 文件备份、校验与确认后恢复；清空课表和单课删除均有确认步骤。
- 保存失败保留输入；损坏数据保留原文供备份；多标签页更新与过期编辑保护。
- 用户输入作为文本安全显示；桌面／手机响应式界面、键盘操作和对话框。

课表是**每周重复的单学期课程表**，切换周次只改变日期，不创建独立的一周数据。当前使用 2026 年度后期的学期标识，五个固定时限；请按学校实际时间修改 `src/data/timetable.js`。

数据只保存到当前浏览器、当前站点地址；不会上传或跨设备同步。备份文件只包含课程，不含 Todo 或 AI 数据。`localhost` 和 `127.0.0.1` 是不同的保存位置。

## 预留部分

- `#study-plan`：AI 条件表单、空状态及结果示例；真实生成、计划编辑、验证和保存未实现。
- `src/services/api.js`：`generateStudyPlan`、`extractTask`、`decomposeTask` 占位函数，不进行网络通信。
- Todo 导航和页面整合区域：留给メンバーB。
- Node.js／Express 后端、LLM、课题关联及双方联调：后续实现。

协作接入约定见 [docs/integration.md](docs/integration.md)。课程模块不会读取、修改或删除队友的任务数据。

## 目录

```text
index.html                     应用入口
src/app.js                     视图、路由、表单与操作流程
src/styles.css                 共通样式与响应式布局
src/components/html.js         用户输入转义
src/components/icons.js        共通图标
src/data/timetable.js           时限、曜日、颜色与类别
src/data/demo.js                主动加载的示例课程
src/services/course-store.js   校验、重叠判断与数据持久化
src/services/courses.js        浏览器内共享的课程服务
src/services/api.js            AI 共通接口占位
tests/course-store.test.js     数据层自动化测试
```

## 验证

运行测试需要 Node.js，无需安装依赖：

```sh
npm test
# 或
node --test
```

测试覆盖课程增删改和刷新恢复、冲突拦截、输入／备份校验、损坏或不可用的存储、保存失败、跨标签页冲突，以及队友数据的隔离。
