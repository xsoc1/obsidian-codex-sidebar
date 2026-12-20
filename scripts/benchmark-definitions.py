"""Optional public Chinese reference transfer test. Never runs in the plug-in.
Run once outside test/CI: python scripts/benchmark-definitions.py <temporary.json> [--390]
For the independent reserve add --reserve <previous-390.json> instead of --390.
Keep excerpts outside the repository. Rows record page/revision IDs for attribution.
"""
import collections
import csv
import json
from pathlib import Path
import re
import sys
import urllib.parse
import urllib.request

titles = """
最小绝对偏差 最小二乘法 切比雪夫逼近 脊回归 Lasso回归 正规方程 费马引理 拉格朗日乘数
梯度下降法 牛顿法 二分法 拉格朗日插值法 秩-零化度定理 商空间_(线性代数) 直和 基变换
相似矩阵 合同矩阵 最小多项式_(线性代数) 特征多项式 凯莱-哈密顿定理 若尔当标准型 奇异值分解 舒尔分解
施密特正交化 正交补 平行四边形恒等式 极化恒等式 柯西-施瓦茨不等式 勾股定理 李括号 伴随表示
雅可比恒等式 基灵型 可解李代数 幂零李代数 轨道-稳定子定理 拉格朗日定理_(群论) 同构定理 正规子群
张量积 对偶空间 夹逼定理 单调收敛定理_(数列) 柯西序列 波尔查诺-魏尔斯特拉斯定理 上极限 下极限
逐点收敛 一致收敛 一致连续 康托尔定理_(一致连续性) 介值定理 极值定理 罗尔定理 中值定理
柯西中值定理 泰勒定理 隐函数定理 反函数定理 链式法则 乘积法则 微积分基本定理 换元积分法
分部积分法 比值审敛法 根值审敛法 交错级数判别法 绝对收敛 魏尔斯特拉斯判别法 收敛半径 单调收敛定理
控制收敛定理 法图引理 依测度收敛 几乎处处收敛 叶戈罗夫定理 卢津定理 富比尼定理 托内利定理
赫尔德不等式 闵可夫斯基不等式 詹森不等式 拉东-尼科迪姆定理 全概率公式 贝叶斯定理 马尔可夫不等式 切比雪夫不等式
弱大数定律 强大数定律 中心极限定理 条件期望 全方差公式 紧空间 全有界空间 可分空间
第二可数空间 连通空间 道路连通空间 贝尔纲定理 一致有界原理 开映射定理_(泛函分析) 有界逆定理 闭图像定理
哈恩-巴拿赫定理 里斯表示定理 弱收敛_(泛函分析) 弱星拓扑 紧算子 巴拿赫不动点定理 热传导方程 波动方程
特征线法 分离变量法 狄利克雷边界条件 诺伊曼边界条件 调和函数 极值原理 弱导数 磨光算子
庞加莱不等式 帕塞瓦尔恒等式
""".split()
with open("tests/fixtures/semantic-380.tsv", encoding="utf-8") as f:
    cases = list(csv.DictReader(f, delimiter="\t"))
assert len(titles) == len(cases) == 122
excluded = set()
reserve = len(sys.argv) == 4 and sys.argv[2] == "--reserve"
if sys.argv[2:] == ["--390"] or reserve:
    group, size = ("reserve", 160) if reserve else ("transfer", 212)
    with open(f"tests/fixtures/{group}-390.tsv", encoding="utf-8") as f:
        cases = list(csv.DictReader(f, delimiter="\t"))
    titles = [row["title"] for row in cases]
    assert len(set(titles)) == len({row["concept"] for row in cases}) == size
    with open("docs/releases/3.8-transfer.tsv", encoding="utf-8") as f:
        excluded = {int(row["publicPageID"]) for row in csv.DictReader(f, delimiter="\t")}
    if reserve:
        excluded.update(r["page"] for r in json.loads(Path(sys.argv[3]).read_text(encoding="utf-8")))
elif sys.argv[2:]:
    sys.exit("Expected an output path and optional --390 or --reserve <previous-390.json>.")
output = Path(sys.argv[1]).resolve()
if Path.cwd().resolve() in output.parents or output.exists():
    sys.exit("Choose a new output file outside the source checkout.")


def pages(names):
    query = urllib.parse.urlencode(dict(
        action="query", prop="extracts|info|pageprops", exintro=1, explaintext=1, exlimit=10,
        titles="|".join(names), redirects=1, format="json", formatversion=2, variant="zh-cn"))
    request = urllib.request.Request("https://zh.wikipedia.org/w/api.php?" + query, headers={
        "User-Agent": "ObsidianSidebarOfflineBenchmark/3.9 (https://github.com/xsoc1/obsidian-codex-sidebar)"})
    with urllib.request.urlopen(request, timeout=30) as response:
        data = json.load(response)["query"]
    redirects = {row["from"]: row["to"] for key in ("normalized", "converted", "redirects") for row in data.get(key, [])}
    by_name = {row["title"]: row for row in data["pages"]}
    for title in names:
        key = title
        for _ in range(6):
            key = redirects.get(key, key)
        yield by_name[key]


rows = []
for start in range(0, len(titles), 10):
    for i, page in enumerate(pages(titles[start:start+10]), start):
        text = page.get("extract", "")
        # Mask titles, English aliases and parenthetical naming notes.
        text = re.sub(r"[（(][^（）()\n]{1,240}[）)]", " ", text)
        text = re.sub(r"\s+", " ", text.replace(r"\displaystyle", ""))
        for name in (titles[i], page["title"], cases[i]["concept"]):
            text = text.replace(re.split(r"[_（( ]", name)[0], " ")
        if "disambiguation" in page.get("pageprops", {}) or len(text.strip()) < 20 or page.get("pageid") in excluded:
            continue
        rows.append(dict(concept=cases[i]["concept"], page=page["pageid"],
                         revision=page["lastrevid"], question=text.strip()[:100]))
# Do not score two different keys against the same article.
counts = collections.Counter(r["page"] for r in rows)
valid = [r for r in rows if counts[r["page"]] == 1]
output.write_text(json.dumps(valid, ensure_ascii=False), encoding="utf-8")
print(len(valid), "nonempty single-target leads;", len(rows)-len(valid), "duplicate targets excluded.")
