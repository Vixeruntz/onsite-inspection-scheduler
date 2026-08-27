#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""validate_report.py — 中文研究报告的结构化质量校验（出 PDF 前必须通过）。

industry-research-zh 技能的“写完先自检”关卡，由 agent 命令行调用：

    python scripts/validate_report.py report.md
    python scripts/validate_report.py report.md --min-chars 10000 --json

校验项
------
1. 字数：正文 CJK 汉字数 ≥ 阈值（默认 10000，不含参考来源章节）。
2. 章节：摘要 / 正文（≥2 章）/ 结论 / 参考来源 四类必备章节是否齐全。
3. 引用编号：正文内 [n] 引用是否从 1 连续、是否每个都能在“参考来源”里找到对应条目、
   是否存在“有来源却从未被引用”的条目。
4. 图表来源超链接：每张图片必须以 `![图N　图题](路径 "https://源头URL")` 携带数据源头
   超链接（title 写 URL），渲染 PDF 时图注会生成可点击的“数据来源↗”。
5. 结论支撑：结论/总结/展望类章节里，是否存在“看起来是结论但没有任何 [n] 支撑”的句子。

退出码：全部硬性检查通过返回 0，否则返回 1（便于 agent 判断是否需要回去补内容）。
默认下“结论缺引用”为告警；加 --strict 则视为硬性失败。
解析逻辑与 verify_citations.py 共享（见 _report_common.py），保证两个校验器判定一致。
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from _report_common import (
    RE_CITE, RE_CJK, CONCLUSION_KEYS, REFERENCE_KEYS, SUMMARY_KEYS,
    collect_citations, collect_images, find_reference_section,
    parse_references, parse_sections, strip_frontmatter, title_has,
)


def split_sentences(body: str):
    # 去掉表格/图片行后，按中文句末标点与换行切句
    cleaned = re.sub(r"^\s*\|.*\|\s*$", "", body, flags=re.MULTILINE)  # 表格行
    cleaned = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", cleaned)              # 图片
    cleaned = re.sub(r">\s?", "", cleaned)                              # 引用块标记
    parts = re.split(r"(?<=[。！？!?])|\n", cleaned)
    return [p.strip(" \t-*·•　") for p in parts if p.strip()]


def validate(text: str, min_chars: int, strict: bool):
    report = {"checks": [], "passed": True, "warnings": []}

    def add(name, ok, detail, hard=True):
        report["checks"].append({"name": name, "ok": bool(ok), "detail": detail, "hard": hard})
        if hard and not ok:
            report["passed"] = False

    body_all = strip_frontmatter(text)
    sections = parse_sections(body_all)
    ref_idx = find_reference_section(sections)

    # ---- 1. 字数（不含“参考来源”章节，避免来源列表灌水充字数）----
    if ref_idx is not None:
        body_for_count = "".join(s[2] for i, s in enumerate(sections) if i != ref_idx)
    else:
        body_for_count = body_all
    cjk = len(RE_CJK.findall(body_for_count))
    total_non_ws = len(re.sub(r"\s", "", body_for_count))
    add("字数 · CJK 汉字数", cjk >= min_chars,
        f"正文汉字 {cjk} 字（阈值 {min_chars}）；非空白字符合计约 {total_non_ws}。")

    # ---- 2. 章节齐全 ----
    has_summary = any(title_has(t, SUMMARY_KEYS) for _, t, _ in sections)
    has_conclusion = any(title_has(t, CONCLUSION_KEYS) for _, t, _ in sections)
    has_reference = ref_idx is not None
    top_titles = [t for lvl, t, _ in sections if lvl == 1]
    body_chapters = [t for t in top_titles
                     if not title_has(t, SUMMARY_KEYS)
                     and not title_has(t, CONCLUSION_KEYS)
                     and not title_has(t, REFERENCE_KEYS)]
    add("章节 · 摘要", has_summary, "找到摘要/执行摘要章节。" if has_summary
        else "缺少“摘要/执行摘要”章节。")
    add("章节 · 正文(≥2章)", len(body_chapters) >= 2,
        f"正文一级章节 {len(body_chapters)} 个：{('、'.join(body_chapters)) or '无'}。")
    add("章节 · 结论", has_conclusion, "找到结论/总结/展望章节。" if has_conclusion
        else "缺少“结论/总结/展望”章节。")
    add("章节 · 参考来源", has_reference, "找到参考来源/参考文献章节。" if has_reference
        else "缺少“参考来源/参考文献”章节。")

    # ---- 3. 引用编号 ----
    cited = collect_citations(sections, ref_idx)
    ref_numbers = {n for n, _t, _u in parse_references(sections[ref_idx][2])} if has_reference else set()

    if not cited:
        add("引用 · 存在行内引用", False, "正文中未发现任何 [n] 形式的引用编号。")
    else:
        max_c = max(cited)
        gaps = [i for i in range(1, max_c + 1) if i not in cited]
        add("引用 · 编号连续", not gaps,
            f"引用范围 [1, {max_c}]，"
            + ("连续无缺号。" if not gaps else f"缺失编号：{gaps}。"))
        missing_src = sorted(cited - ref_numbers) if ref_numbers else sorted(cited)
        add("引用 · 每条都有来源", has_reference and not missing_src,
            "每个被引用编号都能在参考来源中找到对应条目。" if (has_reference and not missing_src)
            else f"以下被引用编号在参考来源中找不到条目：{missing_src or '（无参考来源章节）'}。")
        unused = sorted(ref_numbers - cited)
        if unused:
            report["warnings"].append(f"参考来源中存在从未被正文引用的条目：{unused}（建议删除或补引）。")

    # ---- 4. 图表来源超链接 ----
    images = collect_images(text)
    if not images:
        report["warnings"].append("未检测到任何图表——研究报告应包含数据图表（见 chart-generation.md）。")
    else:
        missing_link = [alt or path for alt, path, title in images
                        if not (title and re.match(r"^https?://", title.split("|")[-1].strip()))]
        add("图表 · 来源超链接", not missing_link,
            f"共 {len(images)} 张图，均携带数据源头超链接（title 为 URL）。" if not missing_link
            else "以下图片缺少源头超链接，请改为 ![图N　图题](路径 \"https://源头URL\")："
                 + "；".join(missing_link))

    # ---- 5. 结论是否有引用支撑 ----
    flagged = []
    for _lvl, title, body in sections:
        if title_has(title, CONCLUSION_KEYS):
            for sent in split_sentences(body):
                if sent.endswith(("：", ":")):   # 表格/清单引导句不是结论，其内容载体另行带引用
                    continue
                if len(RE_CJK.findall(sent)) >= 15 and not RE_CITE.search(sent):
                    flagged.append(f"〔{title}〕{sent[:40]}…")
    if flagged:
        detail = f"以下结论句缺少 [n] 引用支撑（共 {len(flagged)} 句）：\n    - " + "\n    - ".join(flagged[:8])
        add("结论 · 引用支撑", False, detail, hard=strict)
        if not strict:
            report["warnings"].append("结论类章节存在缺引用的句子（详见检查项），建议补充来源。")
    else:
        add("结论 · 引用支撑", True, "结论类章节的关键句均带有引用编号。", hard=strict)

    return report


def render_text(report) -> str:
    lines = ["=" * 60, "  报告结构校验 validate_report", "=" * 60]
    for c in report["checks"]:
        icon = "✅" if c["ok"] else ("❌" if c["hard"] else "⚠️")
        lines.append(f"{icon} {c['name']}")
        for dl in c["detail"].split("\n"):
            lines.append(f"    {dl}")
    if report["warnings"]:
        lines.append("-" * 60)
        lines.append("告警：")
        for w in report["warnings"]:
            lines.append(f"  ⚠️  {w}")
    lines.append("=" * 60)
    lines.append("结果：" + ("✅ 通过（PASS）" if report["passed"]
                            else "❌ 未通过（FAIL）——请回到报告补齐后重跑"))
    lines.append("=" * 60)
    return "\n".join(lines)


def main(argv=None):
    p = argparse.ArgumentParser(description="中文研究报告结构化质量校验")
    p.add_argument("input", help="待校验的 Markdown 报告")
    p.add_argument("--min-chars", type=int, default=10000, help="正文最少 CJK 汉字数（默认 10000）")
    p.add_argument("--strict", action="store_true", help="把“结论缺引用”也视为硬性失败")
    p.add_argument("--json", action="store_true", help="以 JSON 输出")
    args = p.parse_args(argv)

    text = Path(args.input).read_text(encoding="utf-8")
    report = validate(text, args.min_chars, args.strict)

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(render_text(report))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
