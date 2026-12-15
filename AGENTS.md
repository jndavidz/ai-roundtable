# ai-roundtable 项目指令

> **分级**：L0 指令（仓级权威 · agent 每轮必读）｜**更新**：2026-12-15
> **全局规则**：`dev: agent/pi/AGENTS.md`｜**文档纪律主本**：`dev: docs/doc-discipline.md`
> 路径前缀：`ws:` = 本仓根｜`dev:` / `repos:` 见全局 AGENTS.md「环境基线」

## 1. 是什么

Chrome 扩展：让多个 AI 助手围桌讨论、交叉评价（直接操作网页界面，不需 API Key）。实验性原型。

## 2. 仓库属性 / 门禁

- **fork**：`upstream` = `axtonliu/ai-roundtable`，`origin` = `jndavidz/ai-roundtable`，主干 `main`。上游文档不改（唯一例外 = `README.md`，登记于 `docs/adr/0001-upstream-doc-fork-divergence.md`）；**永不 push upstream**。
- 测试：`npm test`；无构建步骤（原生 JS 扩展，`manifest.json` 直接加载）。
- 文档门禁：`bash scripts/run-doc-checks.sh`；三区门禁：`bash /mnt/d/_work/repos/dual-pc-infra/check/doc-consistency-check.wsl.sh`。
- 文档索引：`docs/README.md`（含 `docs/adr/` 与 `docs/agents/`）；新增 / 改名 / 迁移文档同批更新索引。

## 3. 硬红线（机制管不到的部分）

- 上游文档不改（例外与判据见 `docs/adr/0001`）；同步只走 `git fetch upstream && git merge upstream/main`（merge，不 rebase）。
- 真实账号 / 登录态 / Cookie 不入库、不入聊天。
- commit 按文件精确 `git add`，不混入他方未提交现场。

## 4. Agent skills

- Issue tracker：`.scratch/<feature>/`（`spec.md` + `issues/NN-*.md`），规则见 `docs/agents/issue-tracker.md`。
- Domain docs：`GLOSSARY.md` + `docs/adr/`，规则见 `docs/agents/domain.md`。
