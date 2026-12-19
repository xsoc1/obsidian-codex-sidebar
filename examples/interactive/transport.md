# 为什么从 $x-3t$ 出发？

设 $u\in C^1(\mathbb R\times[0,\infty))$ 满足

$$
u_t+3u_x=2,\qquad u(x,0)=x^2.
$$

要求 $u(x,t)$，先固定终点 $(x,t)$。若沿曲线 $(X(s),s)$ 走，令 $v(s)=u(X(s),s)$，则

$$
v'(s)=u_x(X(s),s)X'(s)+u_t(X(s),s).
$$

要使右边恰好是方程的左边，就令 $X'(s)=3$。再用 $X(t)=x$，得到 $X(s)=x+3(s-t)$。于是 $X(0)=x-3t$。负号来自从终点往回找起点。

现在 $v'(s)=2$。从 $0$ 积分到 $t$，得到 $v(t)-v(0)=2t$，因而

$$
u(x,t)=u(x-3t,0)+2t=(x-3t)^2+2t.
$$

反过来，这个函数满足 $u_t=-6(x-3t)+2$、$u_x=2(x-3t)$，故 $u_t+3u_x=2$。令 $t=0$ 就得到给定的初值。

```codex-ui
{
  "schemaVersion": 1,
  "plots": [],
  "symbols": [],
  "focus": [
    {
      "id": "track",
      "title": "从终点回到初始线",
      "at": "负号来自从终点往回找起点。",
      "formula": {
        "lines": [
          "X(0)=x+3(0-t)",
          "X(0)=x-3t",
          "u(X(0),0)=u(x-3t,0)",
          "u(X(0),0)=(x-3t)^2"
        ],
        "moves": [
          {
            "from": "3(0-t)",
            "to": "-3t",
            "rule": "在特征线表达式中令 $s=0$。"
          },
          {
            "from": "x-3t",
            "to": "x-3t",
            "rule": "在初始线上取对应点的函数值。",
            "detail": "整条曲线的终点固定，$s$ 变到零时横坐标是 $x-3t$。"
          },
          {
            "from": "u(x-3t,0)",
            "to": "(x-3t)^2",
            "rule": "用初值 $u(y,0)=y^2$。",
            "substitutions": [
              {
                "general": "y",
                "actual": "x-3t"
              }
            ]
          }
        ]
      }
    }
  ]
}
```
