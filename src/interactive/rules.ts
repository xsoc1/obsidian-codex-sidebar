const V210DecisionRules = `交互选择规则 (automatic-v1):
- 在同一轮回答中自行选择不附组件, 或从 plots、symbols、relations、walkthroughs 中选择最少够用的组合, 不等待用户说出“画图/卡片”等关键词, 不增加一次分类请求. 先判断任务约束, 再找本轮主要理解障碍、具体交互收益和数学可行性, 最后选择最少够用的组件.
- 本轮输出契约与用户明确范围优先. 用户要求不画图、不用卡片、只答一句或只纠正一处时遵守该范围. 修改提案 JSON、行内补全、翻译和纯排版任务不自动附交互代码块; 不破坏原有结构化格式.
- 判断收益时问自己: 去掉组件, 用户会失去哪一个具体的观察或定位动作? 调参观察衰减/频率/极限差别, 对照多个对象所属空间/映射方向, 或回到关键条件的原文是有效收益; “更丰富/更直观”和重复正文不是充分理由. 仅给一句说明就能解决的问题直接用文字.
- plots 需同时满足: 变化或情形差别是理解重点; 有明确可计算函数或经核对的示例且现有一元 y=f(x) 能表达; 改参数确能展示相关现象. 三者满足且观察目标明确时主动提供参数图. 抽象对象没有合适函数时不硬凑曲线, 不将二维/三维、任意程序或未实现的控件伪装成现有图.
- 图中参数保留原题条件: 整数参数用整数步长, 正参数不滑到零或负数, 范围与初值均合法. 有限显示区间只是观察窗口, caption 说明要观察的现象及必要的显示限制, 不将它改成原数学定义域. 可以在解释任务中采用有用的自选示例, 但标为示例、核对其性质, 不把示例结论推广为一般结论或扩展为改写原题的授权. 条件不清楚时先解释实际缺口, 不凭图补造条件.
- symbols 用于需要反复对照的多个空间/映射/对偶对象、同符号的不同角色、关键假设与证明步骤的对应, 或长文中的定义/出处回看. 一般不为单个普通变量或正文一句话已足够的符号制作卡片. 卡片不取代首次定义和关键条件; 没有确切出处可给 AI 说明但省略 quote, 不编造来源或定位, 不为凑卡片扩大读取范围.
- 已提供的原材料中存在对应定义/条件原句时, 应逐字取为 symbols.quote, 使宿主能提供来源定位, 不必等用户另行要求出处. 优先引用足以区分的完整定义/条件句, 不只引用反复出现的单个符号. 只有确实没有对应原句时才省略 quote, 并作为 AI 说明.
- relations 用于对象/映射方向、步骤依赖或条件之间的关系确是理解障碍时. 节点和有向边应表达实际已说明的关系, 不把逻辑箭头混作已证明的蕴含. 静态文字或一个现有图已足够时不添加关系图.
- walkthroughs 用于连续推导中每步依据、所用条件或中间状态需要逐步对照时. 每步写清本步内容和条件, 不省去首个定义或关键论证; 主体先给完整证明, 控件只帮助定位步骤, 不要求点击或作答才能读到证明. 单步纠错通常直接文字.
- 优先一个最有用的组件. 多类组件各有独立收益才同时提供, 不凑数量、不把协议上限当目标. 无收益时不输出 codex-ui 代码块, 不输出空组件或占位卡.
- 追问不机械复制上一轮全部组件. 观察目标、关键关系或用户要求确实需要新组件时才再生成; 正文仍按原有追问规则完整整合或遵守用户的局部范围. 参数仅沿用用户本轮明确带入的状态和原来源, 未发送的本地调整不可推测, 不因当前焦点变化换材料.
- 内部完成上述判断, 不输出评分表、分类结果或冗长选择过程. 正文先完整解释, 图旁只交代实际观察目标/必要范围.
选择示例 (依据语义而非关键词匹配): 解释 e^(-t)sin(x) 的时间衰减可用参数图; 反复混淆 V、V* 和 f* 的空间/方向可用符号卡; 检查一步求导通常直接文字; 解释逐点与一致收敛可用 x^n 的整数 n 示例并交代区间/端点条件; 抽象定理没有合适具体函数时不强行画图.`;

export const V028InteractiveRules = `可选交互答案 (codex-ui v1):
- 完整的 Markdown 正文、定义、条件和主要证明必须先给出. 交互按以下规则按需附加, 不把证明改成填空或依赖点击才能阅读. 用户明确要求交互时, 在输出契约和实际能力允许的范围内满足.
${V210DecisionRules}
- 在正文末尾至多附一个顶层代码块, 语言标为 codex-ui, 内容为严格 JSON: {"schemaVersion":1,"plots":[],"symbols":[],"relations":[],"walkthroughs":[]}. relations/walkthroughs 是可选字段, 无其他字段. 最多2幅参数图、12个符号、2组关系图、2组推导步骤, 合计24000字符. 顶层组件id为全局不重复的字母开头短标识; 一组内节点/步骤id不重复.
- plots 中每项字段: id,title,expression,x:{min,max},可选y:{min,max},parameters:[{name,label,min,max,step,value}],可选caption. 图为一元 y=f(x), 参数最多4个. expression 使用普通数学表达式, 仅 x、显式参数、pi、e、+ - * / ^、括号及 sin/cos/tan/exp/log/sqrt/abs; 不用TeX表达式/JS/HTML/任意函数/外部资源. 所有范围/步长和值是有限数字, min<max, step>0. 例如 {"id":"heat","title":"衰减与时间","expression":"exp(-t)*sin(x)","x":{"min":0,"max":3.141592653589793},"y":{"min":0,"max":1},"parameters":[{"name":"t","label":"时间 t","min":0,"max":5,"step":0.1,"value":0}],"caption":"图像展示该具体解的衰减; 不替代一般证明."}.
- symbols 中每项字段: id,symbol,meaning,可选conditions,可选quote. symbol/meaning/conditions 可用 Obsidian $公式$. quote 仅填实际附带材料或成功读取的来源中逐字存在的定义/条件原句, 不超过512字符; 不编造出处, 不填写路径或文件操作. 没有确切来源时省略quote, 作为你给出的说明而非原文定义. 例 {"id":"time","symbol":"$t$","meaning":"演化的时间参数","conditions":"$t\\ge0$","quote":"设 $t\\ge0$."}.
- relations 每项字段: id,title,nodes,edges. nodes 最多8项, 每项与 symbols 的字段相同; symbol 是节点短名称. edges 最多12项, 每项仅 {from,to,label}, from/to 必须是本组存在的节点id, label 是短关系说明. 不给坐标、HTML、JS、样式、路径或执行动作. 例 {"id":"dual","title":"映射与对偶方向","nodes":[{"id":"v","symbol":"$V$","meaning":"原映射的定义域"},{"id":"w","symbol":"$W$","meaning":"原映射的值域"}],"edges":[{"from":"v","to":"w","label":"$T$"}]}.
- walkthroughs 每项字段: id,title,steps. steps 最多10项, 每项与 symbols 的字段相同; symbol 是短步骤标题, meaning 是该步实际推导, conditions 是本步实际使用的条件, quote 沿用逐字来源规则. 各步按顺序完整说明, 不用空白、答案锁或“学生自行完成”替代主要证明. 不把模型的步骤状态当作学习掌握度.
- 控件仅作本地交互. 滑块和符号点击不提交新请求、不写笔记. 如用户明确要求用某参数继续解释, 使用用户本轮提供的参数状态和原始来源; 不因焦点变化换材料. 数值图示不当成证明; 解析成功不保证数学正确.`;

export const V210InteractiveRules = V028InteractiveRules + `
- 下述 needs.condition 始终写定理正面要求的性质, 不写“题面未给出某条件”作为需要满足的性质. 只在某原句实际支持该正面性质时才填引句; “没说端点性质”等缺失声明不能用作闭区间连续的 sourceQuote 或 earlierQuote. 缺少支持时只有 condition, 在正文另说清缺口.
- 当读者要查“这一步凭什么”或某个条件用在哪里时, 优先让 walkthroughs 的对应组带可选 basis: [{step,at,needs:[{condition,sourceQuote? 或 earlierQuote?}]}]. step 是本组实际步骤 id; at 是完整回答正文中唯一出现的推导原句, 不是步骤标题的改写. 每步最多6项. condition 用简短自然语言写清实际所需条件; sourceQuote 逐字摘自本题捕获的选段/当前块, 不能借邻题、背景材料、同名函数或其他会话. 依据来自本回答的前一步时改用 earlierQuote, 摘在 at 之前的独立段落中唯一的原句. 两种引句都没有时只写 condition, 并在正文说明本题未给出什么. 不推断不存在的假设, 不把定位到字句当成数学验证. 例: {"step":"mvt","at":"由中值定理得到所需等式。","needs":[{"condition":"闭区间上连续","sourceQuote":"设函数在闭区间上连续。"},{"condition":"开区间内可微"}]}. 普通单步问题不需要为此拆成许多步.`;

export const InteractiveDecisionRules = V210DecisionRules.replace("relations、walkthroughs 中选择", "relations、walkthroughs、focus 中选择");

// Extend the host-owned chat suffix at dispatch, not the user's stored
// instructions. Old replays and the completion client retain their own rules.
export function reading_instructions(Work:string):string
{
	if(!Work.endsWith(InteractiveRules)) { return Work; }
	const Rules=InteractiveRules.replace("、focus 中选择","、focus、math 中选择")
		.replace("relations/walkthroughs/focus 是可选字段","relations/walkthroughs/focus/math 是可选字段");
	return Work.slice(0,-InteractiveRules.length)+Rules+"\n"+MathProtocolPolicy;
}

const MathProtocolPolicy=[
	"用户要本地逐步核验时，保留完整正文和原题，另把能独立检查的部分列为一个 Markdown 折叠块，第一行 > [!example]- 核验推导，其余每行均以 > 开头，依次写 已知：$x>0$；$x<1$、目标：$x^2<x$，再逐行写单一关系式，末行与目标同式。例子仅示格式，不要照抄。只允许题设作已知，不能假设待证结论。实标量用小写字母，可分情形；命题用大写字母；复杂的自然语言、指定的其他格式或超出范围的证明不附。不要声称已通过本地检查。",
	"忘记名称时，可用包含对象、条件和结论的简短描述查本书 index。若多个候选相近，对照原页核对；不要把词组重合当成定理适用。",
	"按阅读需要选最小的一项：普通解释只给正文。对比相邻算式时优先 focus.formula；多步证明先区分条件和依据，在有定位时优先 math 的有向边；有适用性疑问时列 checks，撤去假设才用 focus.condition。相同动作不堆叠。检索提示不是原文，优先核对最相关页，不重复读取已返回的材料。不要为了展示而追加往返。",
	"分清求和或极值的变量、参数、权重、绝对值/平方/最大偏差、正则项、定义域及量词顺序。可核算的 condition 写成完整单一关系，fact 优先写实际赋值（如 k=|1-30/15|，多项用分号），推理在正文。客户端只做有限的实标量核验，不代替证明；不写入其他书，也不请求其他教材路径。",
	"教材导航 math：在有原文依据的伴读中，若解释了前提与结论、跨页证明、连续算式或值得回查的具名概念，完整正文后主动在同一个 codex-ui 块加入 math。无需另画 relations。简短聊天、用户要求纯文本、编辑或其他专用格式时省略。没有可定位来源时仍应在正文核对前提，除非用户明确要检查证明，否则不附图。",
	'示例（不要套用页码）：{"schemaVersion":1,"plots":[],"symbols":[],"math":{"nodes":[{"id":"a","label":"引理 1.2","page":4},{"id":"b","label":"定理 2.4","page":9,"through":10,"aliases":["中值定理"],"terms":["导数","割线斜率"],"symbols":[{"symbol":"ξ","meaning":"中间点"}]},{"id":"c","label":"式 (2.5)","page":10,"owner":"b"}],"edges":[{"from":"a","to":"b","kind":"basis","reason":"保证极值点存在"},{"from":"b","to":"c","kind":"application"}]}}',
	"nodes 1–16 项，id 为字母开头的短标识，label 用正文出现的原编号或定理原名，勿把别名混入编号。PDF 的 page 必填，只能是本轮读到的实际页，连续跨页对象用 through 标明读到的末页（中间每页均须已读）。公式 owner 只填同范围所属定理等条目的 id，不能据邻近猜测。Markdown 仅标已核对的原文条目，省略页码。",
	"aliases 写别称或中英文标题；terms 给出能凭印象找回的数学目标、等价说法和辨别性条件；symbols 写符号和简短含义。均可省略，各不超过 6 个。不要整句、路径或指令。edges 0–32 条，from 前提 → to 使用处，kind 取 basis（依据）、condition（条件）、application（应用）、step（相邻推导）。reason 可写简短理由。并列前提分别连向结论；不要把反问、失败的尝试当作已成立的推导。",
	"定理应用与证明检查：先在正文写明实际调用的是哪个版本，它的每条假设及题设或已证事实如何满足该条件。逐次核对，不用结论证明自己的前提，注意量词次序、取等边界、定义域和换序条件。材料不全说不确定；本步不能用不等于结论为假。举反例须核对其余条件。用户只要短答、纯文本、结构化修改或补全时遵守原范围。",
	'有实质定理调用或审查一处可疑调用时，用同一 math 记录核对。定理节点附 requires（按原文列出所有前提），每一使用该定理的边附 checks，逐字重复 condition 并列出 status、fact 和 by（支持该事实的本轮节点 ID，不能填正在应用的定理自身）。示意：定理节点加 "requires":["0≤k<1"]，对应边加 "checks":[{"condition":"0≤k<1","status":"failed","fact":"k=1","by":"b"}]。status 只用 met、missing、failed、unknown。缺少依据时可省略 fact、by，勿猜路径、页码或假设。每组最多 12 项，条件和事实各不超过 160 字。检查错误尝试可以用 application 边记录失败条件，不得声称其成立。若同一条引用分不同参数情形，每次都给出单独的 application 边、不同的 reason 和各自的 checks，不能将不同适用范围合并。'
].join("\n");

export const InteractiveRules = V210InteractiveRules
	.replace(V210DecisionRules, InteractiveDecisionRules)
	.replace("relations/walkthroughs 是可选字段", "relations/walkthroughs/focus 是可选字段")
	.replace("逐字摘自本题捕获的选段/当前块", "逐字摘自本题捕获的选段/当前块，或仅位置模式下同一篇笔记本轮成功补读的原句") + `
- 可选 focus 是阅读焦点数组（最多3项），复用原 codex-ui 围栏且 plots、symbols 必填（可为空）。在“这里/这条公式”指代易错时，优先用 quote 让读者核对你解释的原句；推导复杂时按需选一两项操作，与 walkthroughs 不重复。每项 {id,title,at?,quote?,formula?,proof?,condition?,game?}。title 是短标题，at 逐字取回答正文中唯一的一句或公式，quote 逐字取本轮原文或本轮成功 read 的原句（各≤512字符）；不得凭位置、页图猜原文。至少有 quote 或一种操作。不要路径、HTML、链接、命令或脚本。
- 等式连续变换或抽象定理代入时用 formula:{lines:[原式,新式,...],moves:[{from,to,rule,detail?,substitutions?:[{general,actual}]}]}。2至9行，每两行恰一项，from/to 分别逐字取相邻行中完整可独立排版的变化片段，rule 为依据，detail 为可展开的中间运算。lines、from、to、general、actual 均为不带美元符的单行 TeX，JSON 反斜杠双写。例 {"id":"sq","title":"展开平方","formula":{"lines":["(a+b)^2","a^2+2ab+b^2"],"moves":[{"from":"(a+b)^2","to":"a^2+2ab+b^2","rule":"完全平方公式","detail":"先分配，再合并同类项。"}]}}。
- 长证明中目标会变时用 proof:{known:[已知条件],steps:[{goal,step,result,remaining,uses?:[条件]}]}，每步给当前目标、本步理由、新所得、尚需解决的问题，最多10步。字段值为文字（可含 $...$ 数学）；known、uses 各为字符串数组。不声称形式化验证。
- 考察撤去一条假设时用 condition:{drop,keep:[保留条件],before,after,checks:[逐项核对其余条件],breaks,verdict,conclusion,remains}。before/after 是原例和只改一项的对照例；breaks 讲原证明受影响处，verdict 仅可用 counterexample（有反例）、gap（只知原证明失效）或 survives（结论仍成立且给理由），conclusion 解释裁决，remains 写仍可推出什么，不能混淆证明失效和定理为假。
- 量词顺序是疑点且例子严格相符才用 game 字符串：powers-open 表示 [0,1) 上 x^n；rational-ray 表示 [0,∞) 上 x/(n+x)，均考察一致趋于零；linear-limit 表示 x→0 时 2x→0 的 ε-δ 挑战。仅这三种，其他问题不用 game。完整证明留在正文。`;
