#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""selftest.py — 技能完整性自检套件（维护者/agent 改动任何脚本后跑这一条命令）。

    python scripts/selftest.py            # 全量自检
    python scripts/selftest.py --json     # 机器可读结果

覆盖面
------
1. 全部脚本可编译；
2. 三道质检在【正样本】（samples/sample_report.md）上全过；
3. 三道质检在【负样本夹具】（tests/fixtures/）上按预期失败、且报告中含预期的拦截标记
   ——防止“校验器被改松了仍然全绿”的静默退化；
4. 出图链路（make_chart --demo）与出 PDF 链路（build_report 渲染范文）可用；
   缺 matplotlib / WeasyPrint 时对应步骤记 SKIP 而非 FAIL（环境问题交给 check_env 报告）。

退出码：0 = 无 FAIL（允许 SKIP）；1 = 存在 FAIL。
"""
from __future__ import annotations

import argparse
import json
import py_compile
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SAMPLE = ROOT / "samples" / "sample_report.md"
FIXTURES = ROOT / "tests" / "fixtures"

SCRIPTS = ["_report_common", "check_env", "check_style", "make_chart",
           "build_report", "validate_report", "verify_citations",
           "tavily_search", "qa_report", "selftest"]

RESULTS = []


def record(name, status, detail=""):
    RESULTS.append({"name": name, "status": status, "detail": detail})
    icon = {"PASS": "✅", "FAIL": "❌", "SKIP": "⏭️"}[status]
    print(f"  {icon} {name}" + (f" —— {detail}" if detail else ""))


def run(script, *args, timeout=180):
    return subprocess.run([sys.executable, str(HERE / script), *args],
                          capture_output=True, text=True, timeout=timeout)


def has_module(mod):
    return subprocess.run([sys.executable, "-c", f"import {mod}"],
                          capture_output=True).returncode == 0


# ── 1. 编译 ──────────────────────────────────────────────
def t_compile():
    bad = []
    for s in SCRIPTS:
        try:
            py_compile.compile(str(HERE / f"{s}.py"), doraise=True)
        except Exception as e:
            bad.append(f"{s}: {e}")
    record("脚本编译 ×%d" % len(SCRIPTS), "FAIL" if bad else "PASS", "；".join(bad))


# ── 2. 正样本三关 ────────────────────────────────────────
def t_positive_gates():
    if not SAMPLE.is_file():
        record("正样本三关", "FAIL", f"缺少范文 {SAMPLE}")
        return
    for label, script, args in [
        ("结构关@范文", "validate_report.py", [str(SAMPLE)]),
        ("来源关@范文(离线)", "verify_citations.py", [str(SAMPLE), "--offline"]),
        ("文风关@范文(strict)", "check_style.py", [str(SAMPLE), "--strict-style"]),
    ]:
        r = run(script, *args)
        record(label, "PASS" if r.returncode == 0 else "FAIL",
               "" if r.returncode == 0 else (r.stdout + r.stderr).strip()[-160:])


# ── 3. 负样本必须被拦截（含预期标记）─────────────────────
def t_negative_fixtures():
    cases = [
        ("负样本·文风关拦截", "check_style.py", FIXTURES / "bad_style.md",
         ["套话密度", "语气", "全角"]),
        ("负样本·结构关拦截", "validate_report.py", FIXTURES / "bad_structure.md",
         ["字数", "摘要", "来源超链接", "找不到条目"]),
    ]
    for label, script, fixture, markers in cases:
        if not fixture.is_file():
            record(label, "FAIL", f"缺少夹具 {fixture.name}")
            continue
        r = run(script, str(fixture))
        if r.returncode == 0:
            record(label, "FAIL", "负样本竟然通过了——校验器疑似被改松")
            continue
        missing = [m for m in markers if m not in r.stdout]
        record(label, "FAIL" if missing else "PASS",
               f"缺少预期拦截标记：{missing}" if missing else f"按预期 FAIL 并命中 {len(markers)} 个标记")


# ── 4. 出图与出 PDF 链路 ─────────────────────────────────
def t_chart():
    if not has_module("matplotlib"):
        record("出图链路 make_chart --demo", "SKIP", "未安装 matplotlib（运行 setup.sh 后复测）")
        return
    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / "demo.png"
        r = run("make_chart.py", "--demo", "--out", str(out), "--outdir", td)
        ok = r.returncode == 0 and out.is_file() and out.stat().st_size > 10000
        record("出图链路 make_chart --demo", "PASS" if ok else "FAIL",
               "" if ok else (r.stderr or r.stdout).strip()[-160:])


def t_pdf():
    if not has_module("weasyprint"):
        record("出版链路 build_report@范文", "SKIP", "未安装 WeasyPrint（运行 setup.sh / Docker 后复测）")
        return
    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / "sample.pdf"
        r = run("build_report.py", str(SAMPLE), "-o", str(out), timeout=300)
        ok = (r.returncode == 0 and out.is_file()
              and out.read_bytes()[:5] == b"%PDF-" and out.stat().st_size > 100000)
        record("出版链路 build_report@范文", "PASS" if ok else "FAIL",
               "" if ok else (r.stderr or r.stdout).strip()[-160:])


def main(argv=None):
    p = argparse.ArgumentParser(description="技能完整性自检（改动后必跑）")
    p.add_argument("--json", action="store_true")
    args = p.parse_args(argv)

    t0 = time.time()
    print("=" * 62)
    print("  industry-research-zh 自检 selftest")
    print("=" * 62)
    t_compile()
    t_positive_gates()
    t_negative_fixtures()
    t_chart()
    t_pdf()

    n = {"PASS": 0, "FAIL": 0, "SKIP": 0}
    for r in RESULTS:
        n[r["status"]] += 1
    print("-" * 62)
    print(f"  结果：PASS {n['PASS']} / FAIL {n['FAIL']} / SKIP {n['SKIP']}　（{time.time()-t0:.1f}s）")
    print("=" * 62)

    if args.json:
        print(json.dumps({"results": RESULTS, "summary": n}, ensure_ascii=False, indent=2))
    return 0 if n["FAIL"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
