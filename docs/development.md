# 开发与依赖

## 构建与验收

[3.9 伴读验收](reading-acceptance.md)列出检索与核验题库、公开教材、原生回放、平板交互、跨版本回读、切换基准和独立 CLI 回环检测。

使用 **Node 24**。CI 在 Ubuntu 与 Windows 上构建并运行离线测试。

```bash
npm ci
npm run build
npm test
```

已审阅并提交源码后, 可用 PowerShell 7 执行 `./scripts/package-candidate.ps1`. 它重新构建, 按固定白名单生成单个插件 zip, 回读每个成员并核对 SHA-256, 另存含 source commit 的 `candidate-manifest.json`. 输出在忽略的 `dist/candidates/` 下, 不部署、不读取日常数据或发布. 重复路径已有包时拒绝覆盖.

构建仅生成移动安全入口和源映射。前端不能静态引入 Node/Electron，本机进程仅走桌面入口。移动端无需 API 即可查教材索引、对照原页和核验一步；发送问题需要配置连接。测试不得使用日常笔记、配对数据或真实凭据。

构建时从仓库根目录的 [LICENSE](../LICENSE) 和 [BGE 声明](../scripts/encoding/BGE-LICENSE.txt) 读取声明，作为注释随 `main.js` 交付给 BRAT 和手动安装用户。不要单独修改生成文件。

### 重建离线语义向量（普通构建不需要）

内置表是 [BGE small zh v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5) 在[自编双语数学词表](../scripts/encoding/vocabulary.txt)上的压缩表示。使用 [Xenova 的 ONNX 版](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/75c43b069aac4d136ba6bc1122f995fedcfd2781)，[上游许可](https://github.com/FlagOpen/FlagEmbedding/blob/897baa67c0ffddbfccf4e6776ff55310d67809d4/LICENSE)为 MIT。原模型权重不随插件分发。只在开发机上运行编码器，输入不含笔记、用户查询或验收题。

将上述固定版本的 `vocab.txt` 和 `onnx/model_quantized.onnx` 放到同一个外部目录，用 Python 3.10、NumPy 2.2.6、ONNX Runtime 1.23.2 执行 `python scripts/encoding/distill.py <目录> src/pdf/math-vectors.json`。先对 512 维 CLS 表示去中心化，同主题短语与组均值混合，投影至 96 维并量化。结果是 237 个主题的 876 条词向量，不是完整句子模型。改变词表、权重或归一化时同时更新向量缓存版本，并重测召回和易混项。

### 3.9 检索与证明复验

使用 Node 24 和 Python 3.10。将下面的 `OLD` 替换为已经安装依赖的 3.8.0 标签检出目录，`TMP` 替换为仓库外的临时目录。在本版仓库根目录执行。采集命令只发送预先写好的公开标题，不是运行时依赖。后续词条修订会改变素材；同一比较的两个版本务必复用同一个文件。

```sh
python scripts/benchmark-definitions.py TMP/original.json
python scripts/benchmark-definitions.py TMP/transfer.json --390
python scripts/benchmark-definitions.py TMP/reserve.json --reserve TMP/transfer.json
node --import tsx scripts/benchmark-380.ts OLD TMP/original.json
node --import tsx scripts/benchmark-380.ts . TMP/original.json
node --import tsx scripts/benchmark-transfer.ts TMP/transfer.json OLD
node --import tsx scripts/benchmark-transfer.ts TMP/transfer.json .
node --import tsx scripts/benchmark-transfer.ts TMP/reserve.json OLD reserve
node --import tsx scripts/benchmark-transfer.ts TMP/reserve.json . reserve
node --import tsx scripts/benchmark-proofs.ts
node --import tsx scripts/benchmark-books.ts --long
```

可选：在隔离环境安装 [z3-solver 4.15.4.0](https://pypi.org/project/z3-solver/4.15.4.0/)，执行 `python scripts/verify-real.py`。不可把求解器打进插件。核验内核见 `src/math/proof/`，先检查前提可满足、分母与分支覆盖，再逐步检查否定结论是否不相容。非线性放松的可行点必须代回原式才是反例，预算不足应输出未判定。检索原型见 `src/math/topics.json` 第三列，仅用于排序，不作为引用证据。

## math-writing 是独立的私有依赖

beta.21 内置的数学表达规则吸收 math-writing `0.3.0-candidate.6` 的两项变化：问答先用白话讲清核心，再按需展开；数学条件、反例与证明缺口留在推导旁，验收及交接事项与稿件正文分开。修改预览使用原有理由字段承载后者，不自动新建说明文件。API 直连和其他本机 Agent 也得到这些内置规则，但不会读取 Codex 的私有技能目录。

本仓库当前要求名为 `math-writing` 的技能, 但该技能目前为私有材料, **不在本仓库和发布包中, 也没有本项目可提供的公开下载地址**. 它不是 OpenAI 官方保证供应的同名技能. 仅克隆此仓库可以构建和运行自动化测试, 不能保证完成真实数学问答验收. 请向有权提供它的维护者取得合法副本; 缺少技能时插件会明确停止请求, 不静默跳过或换用另一个技能.

已取得副本的用户可按 Codex 支持的本地技能规则安装. 技能目录需包含带 `name`、`description` 的 `SKILL.md`; 个人级目录为 `~/.agents/skills/math-writing/`. Codex 也支持仓库 `.agents/skills` 等作用域. 安装后在 Codex 技能列表确认 `math-writing` 可见且启用; 如未识别, 按所用 Codex 版本的说明刷新或重启. 本插件不复制私有技能、不代改全局配置. 通用目录与发现方式依据 [OpenAI 官方技能文档](https://learn.chatgpt.com/docs/build-skills), 核对日期为 2026-10-27.

随后在 Obsidian 的 Codex Sidebar 设置中执行 **环境检查**. 该入口分别核对完整 CLI 运行包、登录、模型目录、当前库读取、`math-writing`, 不提交模型推理. 插件通过 `skills/list` 按实际当前库发现已启用技能, 每轮显式加载; 文件存在或诊断目录成功不等于数学输出已验收.

API 直连使用内置数学规则，无需在移动端安装 CLI 或外部技能。

## 验证与发布

- 自动化测试、浏览器布局、受控 HTTP、真实模型、Windows 原生和 iPad 真机分别记录, 不相互代替.
- 原生测试使用唯一命名的临时插件或原创 scratch; 测试后只移除本次拥有的资源, 并核对日常会话、笔记、编辑器及启用状态未变. 移动布局优先使用独立浏览器 fixture, 避免全局 EmulateMobile 污染其他 vault.
- 发起真实模型测试前确认授权及原始测试材料; 未知提交结果先核对, 不自动重试推理.
- 普通 CI 只有读取仓库权限, 不安装日常插件、不创建 release. 标签发布流程另行校验版本和公开资产.

## 复验入口

```bash
node --import tsx --test tests/mobile-load.test.ts tests/composer-material.test.ts
node scripts/check-interactive-ui.mjs
node scripts/check-stream-layout.mjs
```

浏览器脚本使用独立临时 profile，设置 `CODEX_LAYOUT_BROWSER` 为 Chromium 可执行文件，`CODEX_LAYOUT_APP_CSS` 为宿主样式路径。旧版增量合并模拟器仅在 `tests/fixtures/legacy-sync/` 中供离线兼容测试，不进入插件。3.0.0 起不再构建、测试联网或分发独立服务。见 [3.0.0 交付记录](releases/3.0.0.md)。

当前约束见 [AGENTS.md](../AGENTS.md). 旧版本的真实验证与发布证据保存在 [1.1.0 及以前维护档案](history/maintenance-through-1.1.0.md), 其中旧的 current/pending 文字不表示本轮状态.
