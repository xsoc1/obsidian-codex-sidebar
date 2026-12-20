import { expression } from "../math/expression";

// Sparse mathematical features, not user claims. A shared feature is a
// reason to compare statements, never an assertion of equivalence.
const families:[string,RegExp][]=[
	["一阶驻点",/驻点|一阶(?:必要)?条件|内(?:部|点).{0,9}极(?:小|大|值).{0,16}(?:导数|梯度)|梯度.{0,4}(?:为|等于)零/],
	["区间二分",/二分法|区间二分|对半求根|(?:变号|异号|零点|求根).{0,24}(?:对半|一半|中点|折半)|bisect/],
	["商空间",/商(?:线性|向量)?空间|(?:相差|差属于|模去|模掉|之差在).{0,8}子空间|quotientspace/],
	["伴随表示",/伴随表示|adjointrepresentation|固定.{0,5}(?:李括号|[a-z].{0,12}\[[a-z][a-z]\])|ad\(?x\)?y/],
	["李括号循环和",/雅可比恒等式|jacobiidentity|(?:循环|轮换|三重).{0,16}(?:李括号|括号)|\[[a-z]\[[a-z]{2}\]\]/],
	["单调有界收敛",/单调有界|(?:递增|上升|不减|只升不降).{0,18}(?:有界|上界|受限|常数)|(?:递减|下降|不增).{0,18}(?:下界|有界)/],
	["紧集取极值",/极值定理|(?:连续|紧集|闭区间).{0,20}(?:达到|取得|取到).{0,8}(?:极值|界|最大|最小)|(?:上下界|最大值|最小值).{0,10}(?:取到|达到|实现)/],
	["割线与切线",/拉格朗日(?:微分)?中值|(?:割线|切线).{0,16}(?:平行|相同斜率).{0,8}(?:切线|割线)|f\(b\)-f\(a\).{0,14}f['′]/],
	["局部多项式展开",/泰勒|taylor|(?:某点|一点|局部|附近).{0,10}多项式.{0,15}(?:误差|代替|逼近|近似|余项)|多项式.{0,14}余项/],
	["非负重积分",/托内利|tonelli|(?<!不)(?:非负|正值).{0,28}(?:累次积分|重复积分|换序|交换次序|交换积分|二重积分)/],
	["绝对可积换序",/富比尼|fubini|绝对可积.{0,26}(?:累次积分|换序|交换|次序|顺序)/],
	["全方差分解",/全方差|方差分解|组(?:内|间).{0,12}组(?:间|内)|(?:变异|方差).{0,20}(?:各组|组间|组内)/],
	["稠密开集的交",/贝尔纲|bair(?:e|es)category|(?:稠密.{0,4}开集|开.{0,6}稠密).{0,18}(?:求交|交集|仍稠密|还是稠密)|完备.{0,10}第一纲/],
	["分离变量",/分离变量|变量分离|(?:空间.{0,10}时间|时间.{0,10}空间).{0,14}(?:乘积|相乘)|u\(xt\)=x\(x\)t\(t\)/],
	["一致有界性",/一致有界(?:原理|定理|性)|共鸣定理|banach[-–—]?steinhaus|uniformboundedness|逐点有界.{0,18}(?:一致有界|范数有界)/],
	["压缩映射与不动点",/压缩(?:映射|原理|变换|算子)|巴拿赫不动点|banachfixedpoint|contractionmapping|压缩.{0,12}(?:不动点|迭代)|迭代.{0,12}不动点/],
	["开映射",/开映射|openmapping|满射.{0,12}(?:保持开集|开集的像)/],
	["有界逆算子",/逆算子定理|有界逆|bounded(?:inverse|inversetheorem)|逆映射.{0,10}(?:有界|连续)/],
	["闭图像",/闭图(?:像|象|定理)|closedgraph|图(?:像|象).{0,6}闭.{0,12}有界/],
	["泛函延拓",/hahn[-–—]?banach|哈恩.{0,4}巴拿赫|保范延拓|泛函.{0,12}延拓|延拓.{0,10}(?:范数|线性泛函)/],
	["柯西列与完备性",/完备(?:化|性|度量空间)|柯西列.{0,12}(?:收敛|极限)|cauchysequence.{0,14}converg|completemetric/],
	["紧性与子列",/序列紧|列紧|sequentialcompact|(?:子列|子序列).{0,10}收敛|收敛子(?:列|序列)/],
	["紧性与覆盖",/有限子覆盖|开覆盖.{0,12}有限|heine[-–—]?borel|finite(?:open)?subcover/],
	["内积估计",/(?:柯西|cauchy).{0,9}(?:施瓦茨|施瓦兹|schwarz)|内积.{0,14}范数.{0,5}积/],
	["勾股分解",/勾股|毕达哥拉斯|pythagor|正交.{0,12}(?:消去|消失|交叉项|平方和)|平方和.{0,9}正交/],
	["控制收敛",/(?:控制|支配|主导|勒贝格)收敛|dominatedconvergence|可积.{0,9}(?:控制|支配|上界).{0,16}(?:极限|积分)|(?:极限|积分).{0,14}可积.{0,8}(?:控制|支配)/],
	["单调收敛",/单调收敛|monotoneconvergence|beppo[-–—]?levi|(?:递增|单调).{0,8}(?:非负|极限).{0,9}积分/],
	["逐点收敛",/逐点收敛|点态收敛|pointwiseconverg|(?:每一点|每个点|各点|不同点).{0,10}(?:各自|不同|分别).{0,6}n|n(?:可|能|允许|可以)?(?:随|依赖)(?:于)?(?:x|点)/],
	["一致收敛",/一致收敛|uniformconverg|(?:同一|同一个|一个统一的|共同的)(?:个)?n.{0,12}(?:所有|任意|各|每).{0,5}(?:点|x)|n(?:的选取)?(?:不依赖于?(?:x|点)|与(?:x|点)无关)/],
	["一致连续",/一致连续|uniformcontinu|(?:δ|\\delta).{0,8}(?:与x无关|不依赖于?x|不随点变)/],
	["柯西问题与特征线",/特征线|特征曲线|methodofcharacteristics|沿.{0,6}(?:轨线|直线|曲线).{0,8}(?:积分|常微分)/],
	["调和与球平均",/平均值性(?:质)?|球面平均|球平均|调和.{0,12}平均|meanvalueproperty/],
	["弱导数与分部积分",/弱导数|广义导数|weakderivative|分部积分.{0,12}试验函数|导数.{0,8}转移.{0,8}测试函数/],
	["傅里叶展开",/傅里叶(?:级数|展开|系数)|fourierseries|三角级数|正弦.{0,8}余弦.{0,10}展开/],
	["交换子与李括号",/交换子|对易子|李括号|liebracket|commutator|xy-yx|ab-ba/],
	["核与像的维数",/秩.{0,4}零(?:度|空间)|rank[-–—]?nullity|(?:核|零空间).{0,10}像.{0,8}维数|维数公式/],
	["二次型配方",/配方|配成.{0,4}平方|complet(?:e|ing)thesquare/]
];

export function normalized_meaning(S:string)
{
	return S.normalize("NFKC").toLowerCase().replace(/\\(?:left|right|displaystyle|,|;|!)/g,"")
		.replace(/\\(?:lVert|rVert|vert)|\\\||\|\||‖/gi,"∥")
		.replace(/\\forall/g,"∀").replace(/\\exists/g,"∃").replace(/\\(?:var)?epsilon/g,"ε")
		.replace(/[\s$，,。！？?·{}]/gu,"");
}

export function semantic_features(Parts:readonly string[]):string[]
{
	const S=normalized_meaning(Parts.join("\n"));
	if(!S || S.length<2) { return []; }
	const Shape=/[∑Σ∥∣|^∀∃\\²λ⁰]|[Mm]in|最|误差|范数|回归|正则|惩罚|[Ll]east|[Ll]asso|[Rr]idge|损失|逼近/.test(Parts.join(""))?
		expression(Parts.join("\n")):undefined;
	const Found:string[]=Shape?.Tags??[];
	const Error=/误差|偏差|残差|偏离|差值|差距|损失|拟合|residual|error/.test(S);
	const Minimum=/最小|最低|最短|最近|最少|尽量小|最接近|最优|最佳|越小|求极小|minimi[sz]|arg\\?min|\\min/.test(S);
	const Squares=/平方|二次|二范数|2范数|\^2|squared|quadratic|∥(?:_[\w]+)?2/.test(S);
	const Absolute=/绝对(?:值|误差|偏差|损失)|一范数|1范数|leasts?absolute|l1(?:损失|拟合|回归)|∥_1/.test(S);
	const Orthogonal=/正交投影|垂直投影|orthogonalprojection|投影定理|正交残差|法方程|正规方程/.test(S);
	const Best=/最佳逼近|最优逼近|最近点|bestapproximation|距离最(?:小|短)|离.{1,9}最近的(?:元素|点|向量)|最接近.{0,8}(?:直线|平面|子空间)/.test(S);
	const NormDifference=/∥[^∥]{1,40}[-−][^∥]{1,40}∥/.test(S);
	// In a general normed space a best approximation need not minimize a
	// quadratic loss. Require Euclidean/orthogonal or squared-error evidence.
	if(!Shape?.Loss && !Absolute && !Shape?.Penalty && (/最小(?:二乘|平方法)|least[-–—]?squares?|l2(?:拟合|损失|回归)/.test(S) ||
		Minimum && Squares && (Error || NormDifference || /距离|范数|\\sum|∑/.test(S)) ||
		Best && (Orthogonal || /内积|欧氏|hilbert/.test(S)))) { Found.push("二次误差最小化"); }
	if(Orthogonal) { Found.push("正交投影"); }
	if(!Absolute && (Best || Minimum && NormDifference)) { Found.push("最佳逼近"); }
	if(!Shape?.Loss && !Shape?.Penalty && Absolute && Minimum) { Found.push("绝对偏差最小化"); }
	if(Minimum && Error && !Absolute) { Found.push("最小误差"); }
	// The order of quantifiers matters: a shared N is stronger than a
	// pointwise choice. Tags are suggestions, not proofs of convergence.
	if(!Shape?.Scope && /∀x.{0,24}∀ε.{0,12}∃n/.test(S)) { Found.push("逐点收敛"); }
	else if(!Shape?.Scope && /∀ε.{0,12}∃n.{0,20}∀x/.test(S)) { Found.push("一致收敛"); }
	for(const [Name,Test] of families) { if(Test.test(S) && !Found.includes(Name)) { Found.push(Name); } }
	return Found;
}
