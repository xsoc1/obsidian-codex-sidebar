# 2.0 正式版：发布渠道审查

**建议：用 GitHub Latest 分发稳定版，保留 BRAT，不把社区商店上架列为 2.0 的前置条件。** 截至 2026-12-07，GitHub Latest 仍是 `1.1.0`，最高预发布是 `2.0.0-beta.31`。社区目录中的同一插件 ID 指向别人的已归档项目；不能把那个条目作为本项目的更新入口。

## GitHub：稳定标签和资产已具备发布流程，正式版尚不存在

| 已核对的入口 | 结果 |
| --- | --- |
| [GitHub Latest](https://api.github.com/repos/xsoc1/obsidian-codex-sidebar/releases/latest) | `1.1.0`，非草稿、非预发布，6 个附件。公开查询 `2.0.0` 的 [Git 标签](https://api.github.com/repos/xsoc1/obsidian-codex-sidebar/git/ref/tags/2.0.0)和 [Release](https://api.github.com/repos/xsoc1/obsidian-codex-sidebar/releases/tags/2.0.0) 均返回 404。 |
| [默认分支根 manifest](https://github.com/xsoc1/obsidian-codex-sidebar/blob/codex/initial/manifest.json) | `codex/initial` 声明 `1.1.0`。本地开发分支 `codex/multi-backend@cfbc2d1` 的 [manifest](../../manifest.json) 和 [package](../../package.json) 已是 `2.0.0-beta.31`；开发分支版本不决定 GitHub Latest。 |
| [beta.31 标签及附件](https://api.github.com/repos/xsoc1/obsidian-codex-sidebar/releases/tags/2.0.0-beta.31) | 非草稿、预发布；[标签](https://api.github.com/repos/xsoc1/obsidian-codex-sidebar/git/ref/tags/2.0.0-beta.31) 指向 `40fd993`。7 个附件：`manifest.json`、`main.js`、`styles.css`、`main.js.map`、插件 ZIP、Windows bridge ZIP、`candidate-manifest.json`。本次核到附件清单和[标签内 manifest](https://github.com/xsoc1/obsidian-codex-sidebar/blob/2.0.0-beta.31/manifest.json)；附件下载重定向后的 TLS 连接失败，未重新核验附件内容。 |

**正式发布时：**在通过验收的提交上统一 manifest、package 及 lockfile 的版本为 `2.0.0`，补齐流程读取的 `docs/releases/2.0.0.md`（目前没有），另建同名标签，不加 `v`、不移动 beta 标签。[工作流](../../.github/workflows/release.yml)核对标签与 manifest，构建、测试并调用[打包脚本](../../scripts/package-candidate.ps1)；先挂齐 7 个附件，再以非草稿、非预发布和显式 `--latest` 公开。它不更新默认分支。届时从公开端回读 Latest、标签提交、附件 manifest 的 ID/版本和打包清单的 `SourceCommit`；插件的三个直接附件不能用 ZIP 或 GitHub 自动生成的源码包代替。

## 更新：BRAT 的 Latest 不是 GitHub 的 Latest

- **BRAT 跟踪最新版本**：它按语义版本比较该仓库的公开 Release，包含预发布，并读取 Release 附件里的 manifest。按此规则，若新增的只有 `2.0.0`，它将排在 beta.31 之前；以后 `2.0.1-beta.1` 又会排在 `2.0.0` 之前。这是按规则推得的结果，正式版尚不能实测。**只要稳定版**，就编辑原 BRAT 条目，核对仓库为 `xsoc1/obsidian-codex-sidebar` 后选定 `2.0.0`；冻结在 beta.31 的条目不会自行切换，冻结到 2.0 后也不会自行跟进下一补丁。[BRAT 开发者指南](https://github.com/TfTHacker/obsidian42-brat/blob/2.2.0/BRAT-DEVELOPER-GUIDE.md) · [冻结与更新判断](https://github.com/TfTHacker/obsidian42-brat/blob/2.2.0/src/features/BetaPlugins.ts#L561-L585)
- **Obsidian 内置社区更新**：它需要指向本仓库的目录条目，按默认分支根 manifest 的版本找同名 Release，下载 `main.js`、`manifest.json` 及本插件使用的 `styles.css`，不按 Release 标题或 Latest 徽标选包。如果以后上架，正式资产就绪后再让默认分支根 manifest 指向 `2.0.0`，后续 beta 继续留在开发分支。不要承诺内置更新能把同基号的 beta.31 自动转为 2.0.0；BRAT 作者专门说明了这个差异。[Obsidian 官方发布说明](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin) · [BRAT 的版本比较示例](https://github.com/TfTHacker/obsidian42-brat/blob/2.2.0/BRAT-DEVELOPER-GUIDE.md#how-brat-works)

## 最低版本：声明是 1.7.2，兼容性仍需证据

默认分支和 beta.31 的 manifest 都声明 Obsidian `1.7.2`；[构建依赖](../../package-lock.json)实际锁定的 Obsidian API 类型是 `1.14.4`，编译通过不能证明旧宿主可用。抽查到较新的密钥 API 受[宿主能力检查](../../src/main.ts)和[控件检查](../../src/api-settings.ts)保护，不足以据此抬高整个插件下限。另一个独立门槛是 **BRAT 2.2.0 自身要求 Obsidian 1.11.4+**，不能把它写成 Sidebar 的最低版本。[BRAT 官方目录条目](https://community.obsidian.md/plugins/obsidian42-brat)

保留“支持 1.7.2”的承诺前，须在该版本验证正式候选的加载、打开侧栏和缺少较新 API 时的基本路径；若不能验证，改用有依据的下限。当前开发树与公开默认分支都没有 `versions.json`。**门槛不变不必逐版补表**；若提高门槛，在默认分支根目录列出仍兼容旧宿主的最后一个正式版及其下限，让 Obsidian 找得到回退版本。[最低版本要求](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins) · [versions.json 规则](https://docs.obsidian.md/Reference/Versions)

## 商店：仅在需要内置发现和更新时单独立项

[官方社区清单](https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json)按 ID 和仓库名均未查到本项目；[目录中的 `codex-sidebar`](https://community.obsidian.md/plugins/codex-sidebar) 是 Olivier LB 的 **Tandem**，页面标为已归档。官方要求 ID 唯一，且原作者可以[取消归档](https://docs.obsidian.md/community-directory/manage-entry#archive-your-entry)。归档不等于 ID 已释放。若决定上架，先向目录维护方确认 ID 归属或另定唯一 ID 及迁移方案，并由仓库所有者选择官方要求的根 `LICENSE`（目前没有）。这些事项阻塞的是商店路线，不是 GitHub 正式版或按仓库跟踪的 BRAT；不过，同 ID 意味着手动安装目录相同；已装 Tandem 的库不能同时按原目录安装本插件，应在安装说明中明确避免覆盖。不要把改 ID 当作本次发布的例行步骤。
