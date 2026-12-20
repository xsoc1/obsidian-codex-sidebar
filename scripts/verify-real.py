"""Independent arithmetic oracle, optional. Run with z3-solver 4.15.4.0, Node 24.
The generator does not read any notes, test questions or model output. Construct
SMT expressions with the Python API and Obsidian syntax separately; never
evaluate input strings. Compare complete derivations, not a model score.
"""
from collections import Counter
import json
import random
import subprocess

import z3

rng = random.Random(390120)
x, y, t = z3.Reals("x y t")
records = []


def add(family, facts, claim, text):
    reference = z3.SolverFor("QF_NRA")
    reference.set(timeout=1500)
    reference.add(*facts)
    assert reference.check() == z3.sat
    reference.add(z3.Not(claim))
    outcome = reference.check()
    assert outcome != z3.unknown
    records.append((family, outcome == z3.unsat, text))


def sample():
    return rng.choice([v for v in range(-8, 9) if v])


def affine(a, b):
    return f"({a}*x+({b})*y)"


for n in range(480):
    a, b, c, d = (sample() for _ in range(4))
    u, v = rng.randint(-10, 10), rng.randint(-10, 10)
    bad = n % 2
    family = n % 6 // 2
    if family == 0:
        # Independent directions, hence both endpoints are attainable.
        if a*d == b*c:
            d += 1
        p, q = rng.randint(1, 7), rng.randint(1, 7)
        left, right = a*x+b*y, c*x+d*y
        target = p*u+q*v
        claim = p*left+q*right < target if bad else p*left+q*right <= target
        statement = f"{p*a+q*c}*x+({p*b+q*d})*y{'<' if bad else '≤'}{target}"
        add("linear", [left <= u, right <= v], claim,
            f"已知：{affine(a,b)}≤{u}；{affine(c,d)}≤{v}\n目标：{statement}\n"
            f"{p}*{affine(a,b)}≤{p*u}\n{q}*{affine(c,d)}≤{q*v}\n{statement}")
    elif family == 1:
        # Expanded nonnegative quadratic; x=y=0 defeats a strict endpoint.
        k = rng.randint(1, 6)
        quad = (a*x+b*y)**2+k*(c*x+d*y)**2
        lhs = f"{a*a+k*c*c}*x²+({2*(a*b+k*c*d)})*x*y+({b*b+k*d*d})*y²"
        claim = quad > 0 if bad else quad >= 0
        statement = lhs + (">0" if bad else "≥0")
        add("quadratic", [], claim,
            f"目标：{statement}\n{affine(a,b)}²≥0\n{k}*{affine(c,d)}²≥0\n{statement}")
    else:
        # A sign-sensitive fractional inequality with a nonzero denominator.
        lower, upper = sorted([u, v if v != u else v+2])
        positive = a > 0
        scale = n//6 + 1
        divisor = scale*(t-lower if positive else lower-t)
        relation = "<" if positive == bool(bad) else ">"
        goal = 1/divisor < 0 if relation == "<" else 1/divisor > 0
        f = f"(t-({lower}))" if positive else f"({lower}-t)"
        f = f"({scale}*{f})"
        statement = f"1/{f}{relation}0"
        add("rational", [lower < t, t < upper], goal,
            f"已知：{lower}<t<{upper}\n目标：{statement}\n{f}≠0\n{statement}")

assert all(c == 80 for c in Counter((f, v) for f, v, _ in records).values())
assert len({text for _, _, text in records}) == len(records)
node = """
const verify=require('./src/math/proof/review.ts').verify_proof;
const samples=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
console.log(JSON.stringify(samples.map(sample=>{
    const r=verify(sample);
    return {state:r.State,stage:r.Issue?.Stage,line:r.Issue?.Line,witness:!!r.Witness};
})));
"""
score = subprocess.run(["node", "--import", "tsx", "-e", node],
                       input=json.dumps([t for _, _, t in records]).encode("utf-8"),
                       capture_output=True, check=True)
results = json.loads(score.stdout)
assert len(records) == len(results)
counts = Counter()
misses = []
for (name, valid, body), r in zip(records, results):
    correct = (r["state"] == "verified" if valid else
               r["state"] == "conflict" and r["line"] == body.count("\n")+1)
    counts[name, "valid" if valid else "invalid", r["state"]] += 1
    if not correct:
        misses.append((name, valid, body, r))

print(json.dumps({"version": z3.get_version_string(), "cases": len(records), "unique": len(set(t for _, _, t in records)),
                  "counts": [list(key)+[val] for key, val in sorted(counts.items())],
                  "misses": len(misses), "sample": misses[:4]}, ensure_ascii=False))
if misses:
    raise SystemExit(1)
