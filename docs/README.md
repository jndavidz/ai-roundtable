# ai-roundtable docs/ 文档索引

> **分级**：L2 索引（本仓 `docs/` 唯一入口）｜**状态**：现行｜**更新**：2026-12-15
> 分级口径见 `dev: docs/doc-discipline.md`（全局主本）。**新增 / 改名 / 迁移文档 → 同批更新本索引与仓根 `AGENTS.md`**；无 pointer 触达 = 不存在。
> 条目 = 一句话定位（≤60 字）+ 状态；细节回正文读。
> **上游文档不改**：本仓是 `axtonliu/ai-roundtable` 的 fork；本地对上游 `README.md` 的改动已登记为 fork 分歧。

> 计数用 `python3 /mnt/d/_work/repos/dual-pc-infra/check/doc-checks/check_docs_index.py --repo . --counts`（不手写）。

## 1. 现行

| 文档 | 定位 | 状态 |
|---|---|---|
| [adr/0001-upstream-doc-fork-divergence.md](adr/0001-upstream-doc-fork-divergence.md) | 上游文档 fork 分歧登记（`README.md` +44/−2） | L1 权威 · 每次同步后重跑差异表 |
| [agents/issue-tracker.md](agents/issue-tracker.md) | `.scratch/<feature>/` 任务卡规则 | L0 元文档 · 现行 |
| [agents/domain.md](agents/domain.md) | 领域文档规则（`GLOSSARY.md` + `docs/adr/`） | L0 元文档 · 现行 |

## 2. archive（历史）

**无**。本仓无 `docs/archive/`；历史件出现时在本表登记（只增不改，顶部一行取代指针）。

## 3. 仓根相关文档

- [../ai-roundtable-4persona-debate-plan.md](../ai-roundtable-4persona-debate-plan.md) — 四人格辩论方案（L3 计划）

## 4. 上游（勿动 · 常拉取）

本仓 `docs/` 下**无上游文件**；上游改动集中在**仓根 `README.md`**（唯一被改上游文件，见 `docs/adr/0001`）。
上游新增 `docs/` 文件时：不在本索引登记为自研，也不本地修改。
