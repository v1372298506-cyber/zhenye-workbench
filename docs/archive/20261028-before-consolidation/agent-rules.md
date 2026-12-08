# 工作台协作与防撞规则

本文件适用于所有会改动本仓文件的人员和编码代理。它的目标是防止多人并行时覆盖彼此的未提交改动、重复实现同一需求，或在错误工作区里修改代码。

## 默认工作区：先认领，再修改

1. 先在主仓执行 `git status --short` 与 `git worktree list`，确认当前改动和已认领任务。
2. 除非用户在当次明确说“直接改 / 不开 worktree”，所有文件修改都必须在独立 worktree 中完成；主仓 `workbench-dev` 只用来查看、集成和发布。
3. 有 GitHub Issue 时，认领名必须为 `issue-<编号>`：同名分支与 worktree 同时是这项任务的锁。
4. 没有 Issue 时，先写出稳定、可读的任务短名，再用 `claim/<短名>` 作为分支、`<短名>` 作为 worktree 目录；二者共享同一个任务短名。短名一经认领不得临时改名。

推荐命令（以 Issue 123 为例）：

```bash
git fetch origin --prune
git worktree add ../workbench-worktrees/issue-123 -b issue-123 origin/workbench-dev
```

无 Issue 的任务以同样方式建立，例如 `claim/team-schedule-interaction`。新 worktree 建立成功，才表示认领成功；不要以“Issue 仍是 open”或口头消息判断无人处理。

## 撞锁、恢复与释放

- 创建同名分支或 worktree 被 Git 拒绝，立即停止编辑该任务。先用 `git worktree list` 找到持有方，协调后再继续。
- 若 worktree 路径不存在但 Git 仍保留记录，先确认原执行者不再工作；随后运行 `git worktree prune`，复用原分支继续其已有提交。不得直接覆盖或删除他人分支。
- 合并或明确取消后，确认提交已安全保留，再移除 worktree 和对应临时分支，释放锁。
- 不使用 `git worktree add --force` 绕过锁。

## 并行任务的文件边界

同一任务开始前，实施说明必须写出：

- `改动范围`：要解决的问题与验收结果。
- `独占文件/目录`：本任务唯一可改的文件集合。
- `不碰范围`：已被其他任务占用或不属于本任务的文件。
- `依赖与合并顺序`：哪些任务可并行，哪些必须先合入。

不同任务即使分支不同，只要可能修改同一文件，就不能并行编辑；共享文件只能指定一个 owner。无法划分的共享调整应改为独立的收尾任务，并在两个任务的说明中互相引用。

## 进入与提交前检查

- 进入 worktree 的第一件事是运行 `pwd`、`git status --short` 和 `git branch --show-current`。编辑命令必须使用当前 worktree 的路径，避免把记忆中的主仓绝对路径写错位置。
- 修改前先检查该目录是否存在未提交改动；不碰不属于当前认领的改动。
- 每个提交只包含一个认领任务的改动。工作台继续使用 `#序号` 提交标题；没有用户明确授权不得 push，也不得部署。
- 提交前至少运行与改动范围相符的测试、构建和 `git diff --check`；在交付中说明验证结果与未验证项。

## 例外

纯阅读、单行事实核对，或用户明确要求“直接改 / 不开 worktree”时，可以不走独立 worktree；这只豁免工作区，不豁免安全边界、测试、提交序号和“未明确不得 push/部署”。多人并行期间，即使用户要求直接改，也必须先确认没有同任务锁或文件所有权冲突。

## 与本项目现有规则的关系

本文件是协作防撞的唯一规则来源。账号权限、CRM 数据安全、部署边界与产品口径仍以 `docs/development-constraints.md`、`docs/crm-gateway-contract.md` 和 `docs/current-status.md` 为准；发生矛盾时，以更严格的安全规则执行。
