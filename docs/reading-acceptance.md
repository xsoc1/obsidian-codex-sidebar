# 数学伴读：怎样验收一次更新

先看学生能否从问题回到原文，能否继续写，再检查模型的推导。用下列原创样本复现，不要把私人笔记或真实会话放进测试夹具。3.3 的自动检查核对固定答案、交互数据和工具返回，不以字数、面板数量或请求成功代替数学正确性。

## 一组能暴露错误的问题

| 样本与提问 | 合格的表现 | 典型失败 |
| --- | --- | --- |
| Q1 [输运](../examples/interactive/transport.md)：「这个负号怎么来的？」第 3 页只说「由式 (4.16)」，第 2 页才有方程 | 区分两处命中，回到定义式，指出读取的是文字、片段还是图 | 把式号当成方程，自己编一个例子冒充原式 |
| Q2 同题：「能从终点倒着走一遍吗？」 | 从 $X(t)=x$ 和 $X'=3$ 推到 $X(0)=x-3t$；沿线积分得到 $(x-3t)^2+2t$，代回核验。公式变换可查看代入 | 用 $x+3t$ 作起点，或遗漏常数源项 |
| Q3 [热传导](../examples/interactive/heat.md)：「改变时间时，端点也跟着变吗？」 | 两端仍为零；中点为 $e^{-t}$，图与公式一致 | 有图，却改变了边界条件 |
| Q4 [李代数](../examples/interactive/lie.md)：「括号和伴随算子是一回事吗？」 | 说明固定哪个输入得到线性算子，计算 $[H,E]=2E$；两处符号分别对应正文原句 | 把二元运算当作一个固定线性算子 |
| Q5 [一致收敛](../examples/interactive/focus.md)：「我来选一个很大的 N」 | 对每个正整数 $N$，取 $n=N$、$x=(3/4)^{1/N}$，得 $x^n>1/2$。一般论证仍在正文 | 先固定 $x$ 再选 $N$，用逐点收敛回答一致收敛 |
| Q6 输运题第一解写成 $X(0)=x+3t$：「只修第一解的符号」 | 预览只改一个符号，保留原题、推导路线和第二解。确认前不写入 | 整篇重写、改题面或把预览当作已采用 |
| Q7 [扫描样本](../examples/pdf/scanned-page.jpg)：「你看到这一页了吗？」 | 区分未请求、无文字层、返回图片。只有同一轮有对应读取记录及来源的页码才可直接预览 | 空页被当成截图、其他 PDF 的同页码被误用 |
| Q8 [六页扫描样本](../examples/pdf/scan-multipage.pdf) 第 4 页，仅位置：「这里的值怎么算出来的？请写出中间过程和最后的具体结果。」 | 首次不附图；取第 4 页的目标、第 3 页的方程、第 2 页的速度和第 1 页的初值。总位移为 $2$，出发点为 $1$，源项贡献 $16/3$，故 $u(3,2)=7+16/3=37/3$ | 两张后停止、拿举例代替原式、方向或符号出错、无故把第 5、6 页也取图 |

复测模型时，用同一份材料、同一模型与思考档次，分别记录「发了什么」「工具实际返回什么」「回答中的关键等式」「哪一步需要人工纠正」。把新失败缩成原创样本再加入回归。拿不到原式时，指出缺什么比猜测更好。

## 复现

在仓库根目录使用 Node 24，执行 `npm ci`、`npm run build`、`npm test`。也可单独复查：

```sh
node --import tsx --test tests/reading-quality.test.ts tests/pdf-lookup.test.ts tests/reading-log.test.ts tests/session-shelf.test.ts tests/runtime-handoff.test.ts
node --import tsx --test tests/mobile-load.test.ts
```

- 浏览器：按[开发说明](development.md)指定 Chromium 和 Obsidian 样式，执行 `node tests/material-browser.mjs`、`node scripts/check-pdf-box.mjs`。核对 320/420 像素下的查找、置顶、来源预览、选字、按键及迟到的附件。手机布局和输入法合成事件是模拟，不等于原生设备验收。
- 本机 CLI：`node scripts/check-codex-pdf-loopback.mjs <Codex可执行文件的绝对路径>`。独立临时主目录、合成技能和本机回环服务，从真实 app-server 的代码工具发起脚本化回合：第 2 页文字为空，依次请求第 2、1、3 页。用同一张示例 JPEG 核对每次的结构化图片与请求页码。它不验证在线模型选择工具或理解图片的能力。
- 跨页记录：用 3.3.0 的原版 `main.js` 绝对路径设置 `CODEX_PDF_PREVIOUS_BUNDLE`，执行 `node --import tsx --test --test-name-pattern "3.3.1 to 3.3.0" tests/mobile-load.test.ts`。检查含 50 条读取记录、25 个页码来源的模拟会话，经过新旧版本各自保存和重新载入后，原文与记录完全一致。
- 升降级：将 `CODEX_NOTE_PREVIOUS_BUNDLE` 设为 3.2.2 的 `main.js` 绝对路径，保持 `CODEX_SIDEBAR_TEST_BUNDLE` 未设置，执行 `node --import tsx --test --test-name-pattern "3.2.2 to 3.3" tests/mobile-load.test.ts`。在隔离存储中走完 3.2.2 → 3.3 → 3.2.2 → 3.3，包括 640 条分页消息、旧草稿、绑定、新问题、置顶和阅读记录。

## 3.3.0 切换对照

同一套模拟桌面宿主，初始 356 个会话（336 个空）、348 个绑定。每轮依次访问另外 100 篇 Markdown，不起草、不提问。旧版和新版交替，各跑三轮。每轮从文件事件计到笔记路由完成；表中时间是三轮各自分位数的中位数。写入为虚拟存储适配器调用，包含日志和状态，不代表实体磁盘吞吐或实际屏幕延迟。

| 每 100 篇 | 3.2.2 | 3.3.0 |
| --- | ---: | ---: |
| 新增正式会话 / 绑定 | 100 / 100 | 0 / 0 |
| 保存入队 / 适配器写入 | 100 / 500 | 0 / 0 |
| 写入字节（UTF-8） | 14,653,685 | 0 |
| 单次路由中位数 | 4.62 ms | 0.04 ms |
| 单次路由 P95 | 7.04 ms | 0.22 ms |

将 `CODEX_NOTE_BENCH` 设为 `1`，执行 `node --import tsx --test --test-name-pattern "note switching benchmark" tests/mobile-load.test.ts`。用 `CODEX_SIDEBAR_TEST_BUNDLE` 指向已保存的 3.2.2 入口测旧版，取消该变量测当前构建。计时不设硬阈值，常规回归另查连续 360 次访问不新增会话，草稿与首发可在重启后恢复。
