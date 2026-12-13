# ai-roundtable 项目指令

> **分级**：L0 指令（仓级权威 · agent 每轮必读）｜**真源**：本文件（仓根）
> **全局规则**：`dev: agent/pi/AGENTS.md`（7 个 agent 共用）｜**文档纪律**：`dev: docs/doc-discipline.md`（全局主本）
> **状态**：现行｜**更新**：2026-12-13
> 路径约定：`ws:` = 本仓根；`dev:` = 全局 AGENTS.md「环境基线」定义的工作区根。本文件只留判据与指针，事实细节回 README / docs。

## 1. 定位

Chrome 扩展：让多个 AI 助手围桌讨论、交叉评价（直接操作网页界面，不需 API Key）。实验性原型。

## 2. 仓库属性（VERIFIED 2026-12-13）

- **fork**：`upstream` = `axtonliu/ai-roundtable`，`origin` = `jndavidz/ai-roundtable`，主干 `main`。
- **上游文档不改**；已存在的唯一例外 = `README.md`（描述 fork 侧 `/summary` 汇总与回复聚合功能），登记于 `docs/adr/0001-upstream-doc-fork-divergence.md`。

## 3. 命令

- 测试：`npm test`（`package.json` 内 11 个 node 测试文件，串行执行）
- 无构建步骤（原生 JS 扩展，`manifest.json` 直接加载）

## 4. 目录地图

| 路径 | 职责 |
|---|---|
| `manifest.json` · `background.js` | 扩展入口与后台逻辑 |
| `content/` · `sidepanel/` · `shared/` | 页面注入、侧栏、共享常量与工具 |
| `test/` | `npm test` 跑的 11 个测试 |
| `docs/` | 自研文档（见 §6） |
| `diagnose-glm.user.js` | 一次性诊断脚本 |

## 5. 硬红线

- **上游文档不改**（例外与判据见 `docs/adr/0001`）；**永不 push upstream**。
- 同步只走 `git fetch upstream && git merge upstream/main`（merge，不 rebase）。
- commit 按文件精确 `git add`，不混入他方未提交现场。
- 真实账号 / 登录态 / Cookie 不入库、不入聊天。

## 6. 文档体系

本仓文档量小，索引内联于此（无 `docs/README.md`）：

| 文档 | 分级 | 一句话 |
|---|---|---|
| `README.md` | L1 权威（上游文件，含 fork 分歧） | 项目介绍与功能用法；fork 侧改动见 ADR-0001 |
| `GLOSSARY.md` | L2 术语 | 领域术语表 |
| `ai-roundtable-4persona-debate-plan.md` | L3 计划 | 四人格辩论方案 |
| `docs/adr/0001-upstream-doc-fork-divergence.md` | L1 权威 | 上游文档 fork 分歧登记 |
| `docs/agents/issue-tracker.md` | L0 元文档 | `.scratch/<feature>/` 本地 issue 规则 |
| `docs/agents/domain.md` | L0 元文档 | `GLOSSARY.md` + `docs/adr/` 领域文档规则 |

**铁律**：新增 / 改名 / 迁移文档 → 同批更新本表；无 pointer 触达 = 不存在。

## 7. Agent skills

- Issue tracker：`.scratch/<feature>/`（`spec.md` + `issues/NN-*.md`），规则见 `docs/agents/issue-tracker.md`
- Domain docs：`GLOSSARY.md` + `docs/adr/`，规则见 `docs/agents/domain.md`
