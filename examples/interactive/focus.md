# 三处可以停下来想一想的推导

设 $T$ 是 Hilbert 空间上的有界线性算子。内积的第二个变量取什么？把 $\|Tu\|^2$ 写成 $\langle Tu,Tu\rangle$，再在伴随的定义里取 $x=u$、$y=Tu$，就得到 $\langle u,T^*Tu\rangle$。

极限是否还在原空间里？非空完备度量空间上的压缩自映射 $T$ 若压缩常数为 $1/2$，任取 $x_0$ 并令 $x_{n+1}=Tx_n$。将相邻距离的上界 $2^{-k}d(x_0,x_1)$ 从 $k=n$ 累加到 $m-1$，便有 $d(x_n,x_m)\le 2^{1-n}d(x_0,x_1)$。完备性给出空间内的极限 $p$，连续性给出 $Tp=p$。两个不动点之间的距离至多是自身的一半，只能为零。若在 $(0,1]$ 上取 $T(x)=x/2$，唯一可能的不动点 $0$ 已被删去。

逐点收敛不要求共用一个指标。对每个固定的 $x\in[0,1)$，有 $x^n\to0$。但不论正整数 $N$ 多大，取 $n=N$ 和 $x=(3/4)^{1/N}$，都有 $x^n=3/4>1/2$，故收敛不一致。

```codex-ui
{
  "schemaVersion": 1,
  "plots": [],
  "symbols": [],
  "focus": [
    {
      "id": "adjoint",
      "title": "把算子移到右边",
      "at": "内积的第二个变量取什么？",
      "quote": "设 $T$ 是 Hilbert 空间上的有界线性算子。",
      "formula": {
        "lines": [
          "\\|Tu\\|^2",
          "\\langle Tu,Tu\\rangle",
          "\\langle u,T^*Tu\\rangle"
        ],
        "moves": [
          {
            "from": "\\|Tu\\|^2",
            "to": "\\langle Tu,Tu\\rangle",
            "rule": "用内积写出范数的平方。",
            "detail": "在 $\\|v\\|^2=\\langle v,v\\rangle$ 中取 $v=Tu$。"
          },
          {
            "from": "\\langle Tu,Tu\\rangle",
            "to": "\\langle u,T^*Tu\\rangle",
            "rule": "伴随的定义：$\\langle Tx,y\\rangle=\\langle x,T^*y\\rangle$。",
            "detail": "先令 $x=u$，再取 $y=Tu$。右边第二个变量就是 $T^*(Tu)$。",
            "substitutions": [
              {
                "general": "x",
                "actual": "u"
              },
              {
                "general": "y",
                "actual": "Tu"
              }
            ]
          }
        ]
      }
    },
    {
      "id": "fixed",
      "title": "压缩映射与完备性",
      "at": "极限是否还在原空间里？",
      "proof": {
        "known": [
          "$X$ 是非空完备度量空间。",
          "$T:X\\to X$ 的压缩常数为 $1/2$。"
        ],
        "steps": [
          {
            "goal": "证明迭代列是基本列。",
            "uses": [
              "压缩性",
              "三角不等式"
            ],
            "step": "取 $x_0\\in X$，令 $x_{n+1}=Tx_n$。当 $m>n$ 时，把相邻距离相加，用几何级数估计。",
            "result": "$d(x_n,x_m)\\le 2^{1-n}d(x_0,x_1)$，所以迭代列是基本列。",
            "remaining": "极限必须属于 $X$，还要验证它是不动点。"
          },
          {
            "goal": "在 $X$ 内找到不动点。",
            "uses": [
              "完备性",
              "压缩映射连续"
            ],
            "step": "基本列收敛到某个 $p\\in X$，对迭代关系取极限。",
            "result": "$Tp=p$。",
            "remaining": "排除第二个不动点。"
          },
          {
            "goal": "证明唯一性。",
            "uses": [
              "压缩性"
            ],
            "step": "若 $Tq=q$，则 $d(p,q)\\le d(p,q)/2$。",
            "result": "$d(p,q)=0$，即 $p=q$。",
            "remaining": "存在性和唯一性均已证明。"
          }
        ]
      },
      "condition": {
        "drop": "空间完备",
        "keep": [
          "非空度量空间",
          "自映射",
          "压缩常数为 $1/2$"
        ],
        "before": "$X=[0,1]$，$T(x)=x/2$，不动点是 $0$。",
        "after": "改用 $X=(0,1]$，沿用通常距离和同一映射。",
        "checks": [
          "$1\\in X$，通常距离限制在子集上仍是度量。",
          "$0<x/2\\le 1$，故像仍在 $X$ 中。",
          "$|Tx-Ty|=|x-y|/2$。"
        ],
        "breaks": "从 $1$ 出发，迭代列 $2^{-n}$ 是基本列，但唯一可能的极限 $0$ 不在 $X$ 中。",
        "verdict": "counterexample",
        "conclusion": "方程 $x=x/2$ 只有解 $0$，此处不存在不动点。",
        "remains": "若有不动点，压缩性仍保证唯一。"
      }
    },
    {
      "id": "powers",
      "title": "谁先选 N？",
      "at": "逐点收敛不要求共用一个指标。",
      "game": "powers-open"
    }
  ]
}
```
