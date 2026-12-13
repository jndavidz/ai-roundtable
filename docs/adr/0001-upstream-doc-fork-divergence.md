# ADR-0001 上游文档 fork 分歧登记（ai-roundtable）

> **状态**：已定案（2026-12-13）｜**分级**：L1 权威（就地修订 · 不勘误不追加）
> **判据**：`dev: docs/doc-discipline.md`「上游 fork 文档不改」；用户 2026-12-13 裁决：**涉及 fork 代码的上游文档改动，接受为 fork 分歧并补 ADR 说明**。

## 背景

`ai-roundtable` 是 `axtonliu/ai-roundtable` 的 fork（`origin` = jndavidz/ai-roundtable，`upstream` = axtonliu/ai-roundtable，主干 `main`）。
本地对 1 个**上游已存在的根级文档**做了改动，需登记。

## 裁决

**新增内容描述 fork 侧新增代码功能，接受为 fork 分歧，不回滚。**

| 上游文件 | 改动量 | 改动内容 | 判定 |
|---|---|---|---|
| `README.md` | +44/−2 | `/summary` 一键汇总（指定模型结构化总结全部勾选模型的最新回复）、**回复聚合**（不经 AI 加工，收集各模型回复原文到侧栏，可一键复制）；中英双语功能列表与用法段同步 | 涉及 fork 代码（`background.js` / `sidepanel/` 侧 fork 侧实现；HEAD `0b85a1c` 亦为 fork 侧聚合修复） |

## 同步策略

- `git fetch upstream && git merge upstream/main`（**merge，不 rebase**）。
- **永不 push upstream**。
- 每次同步后重跑 `git diff --stat upstream/main HEAD -- README.md`：新增被改上游文件必须在此登记。

## 不做的事

- 不回滚 `README.md`（回滚会使功能文档与 fork 代码不一致）。
- 不把**非代码事实**写进上游文件——那类内容写自研路径（`docs/`）。
