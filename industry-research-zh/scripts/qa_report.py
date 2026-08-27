#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""qa_report.py — 一条命令跑完三道质检（结构 → 来源 → 文风）。

    python scripts/qa_report.py <报告.md>
    python scripts/qa_report.py <报告.md> --offline --strict-style --min-chars 10000

等价于依次执行 validate_report / verify_citations / check_style 并汇总结论；
三关全过退出码为 0（此时才允许 build_report 出 PDF），任一不过为 1。
单跑某一关排查细节时，仍可直接调用对应脚本。
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def run_gate(label, script, args):
    t0 = time.time()
    proc = subprocess.run([sys.executable, str(HERE / script), *args],
                          capture_output=True, text=True)
    dt = time.time() - t0
    return {"label": label, "rc": proc.returncode, "secs": dt,
            "out": proc.stdout, "err": proc.stderr}


def main(argv=None):
    p = argparse.ArgumentParser(description="一键三关：结构 / 来源 / 文风 质检聚合入口")
    p.add_argument("input", help="待检的 Markdown 报告")
    p.add_argument("--min-chars", type=int, default=10000, help="结构关字数阈值（默认 10000）")
    p.add_argument("--strict", action="store_true", help="结构关：结论缺引用也算硬性失败")
    p.add_argument("--offline", action="store_true", help="来源关：跳过联网核验，仅格式校验")
    p.add_argument("--strict-url", action="store_true", help="来源关：URL 不可达也算失败")
    p.add_argument("--strict-style", action="store_true", help="文风关：告警升级为硬性失败")
    p.add_argument("--quiet", action="store_true", help="只输出汇总，隐藏各关详细报告")
    args = p.parse_args(argv)

    md = str(Path(args.input))
    gates = [
        run_gate("结构关 validate", "validate_report.py",
                 [md, "--min-chars", str(args.min_chars)] + (["--strict"] if args.strict else [])),
        run_gate("来源关 verify  ", "verify_citations.py",
                 [md] + (["--offline"] if args.offline else [])
                      + (["--strict-url"] if args.strict_url else [])),
        run_gate("文风关 style   ", "check_style.py",
                 [md] + (["--strict-style"] if args.strict_style else [])),
    ]

    if not args.quiet:
        for g in gates:
            print(g["out"], end="")
            if g["err"].strip():
                print(g["err"], file=sys.stderr, end="")
            print()

    print("=" * 62)
    print("  三关汇总 qa_report")
    print("=" * 62)
    all_ok = True
    for g in gates:
        ok = g["rc"] == 0
        all_ok = all_ok and ok
        print(f"  {'✅' if ok else '❌'} {g['label']}  （{g['secs']:.1f}s）")
    print("-" * 62)
    if all_ok:
        print("  结论：✅ 三关全过 —— 可执行 build_report.py 出 PDF。")
    else:
        print("  结论：❌ 存在未通过关卡 —— 按上方对应关卡的修复指引改完后重跑本命令。")
    print("=" * 62)
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
