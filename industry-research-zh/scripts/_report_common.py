#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""_report_common.py —— validate_report / verify_citations 共享的报告解析逻辑。

内部模块（下划线开头）：把两个校验脚本重复维护的 frontmatter / 标题 / 引用 /
来源条目解析收拢到一处，避免"改一处漏一处"导致两个校验器判定不一致。
脚本以 `python scripts/validate_report.py` 方式运行时，Python 会把脚本所在目录
加入 sys.path，因此 `import _report_common` 在任意 CWD 下都可用。
"""
from __future__ import annotations

import re

# ── 正则：与报告 Markdown 的书写约定一一对应 ─────────────────────────────
RE_FRONTMATTER = re.compile(r"^﻿?---[ \t]*\r?\n.*?\r?\n---[ \t]*\r?\n", re.DOTALL)
RE_FENCED = re.compile(r"```.*?```", re.DOTALL)
RE_HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*(?:\{[^}]*\})?\s*$", re.MULTILINE)
# 行内引用 [1] / [1,2] / [1、2] / [1-3]；排除 Markdown 链接 [text](url)
RE_CITE = re.compile(r"\[(\d+(?:\s*[,，、\-–~]\s*\d+)*)\](?!\()")
# 参考条目：1. ... / [1] ... / 1) ...
RE_REF_ENTRY = re.compile(r"^\s*(?:\[(\d+)\]|(\d+)[.)、])\s+(.*\S)?\s*$")
RE_URL = re.compile(r"https?://[^\s)）】、，。；]+")
RE_CJK = re.compile(r"[㐀-䶿一-鿿豈-﫿]")
# 图片：![alt](path "title")，title 可选——按本技能约定 title 写数据源头 URL
RE_IMG = re.compile(r'!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"([^"]*)")?\s*\)')

SUMMARY_KEYS = ("摘要", "执行摘要", "概要", "abstract", "executive summary")
CONCLUSION_KEYS = ("结论", "结语", "总结", "展望", "结论与展望", "投资建议", "小结")
REFERENCE_KEYS = ("参考来源", "参考文献", "参考资料", "引用来源", "资料来源", "references")


def strip_frontmatter(text: str) -> str:
    return RE_FRONTMATTER.sub("", text, count=1)


def strip_fenced(text: str) -> str:
    return RE_FENCED.sub("", text)


def expand_cite_group(group: str):
    """把 '1,3-5' 这类引用串展开为 [1,3,4,5]。"""
    nums = []
    for part in re.split(r"[,，、]", group):
        part = part.strip()
        m = re.match(r"^(\d+)\s*[-–~]\s*(\d+)$", part)
        if m:
            a, b = int(m.group(1)), int(m.group(2))
            nums.extend(range(min(a, b), max(a, b) + 1))
        elif part.isdigit():
            nums.append(int(part))
    return nums


def parse_sections(text: str):
    """按标题切分为 [(level, title, body_text), ...]。"""
    matches = list(RE_HEADING.finditer(text))
    sections = []
    for i, m in enumerate(matches):
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        sections.append((len(m.group(1)), m.group(2).strip(), text[start:end]))
    return sections


def title_has(title: str, keys) -> bool:
    low = title.lower()
    return any(k.lower() in low for k in keys)


def find_reference_section(sections):
    for idx, (_lvl, title, _body) in enumerate(sections):
        if title_has(title, REFERENCE_KEYS):
            return idx
    return None


def collect_citations(sections, ref_idx):
    """收集正文（排除参考来源章节、排除代码块）中的全部 [n] 引用编号。"""
    if ref_idx is not None:
        text = "".join(s[2] for i, s in enumerate(sections) if i != ref_idx)
    else:
        text = "".join(s[2] for s in sections)
    cited = set()
    for m in RE_CITE.finditer(strip_fenced(text)):
        cited.update(expand_cite_group(m.group(1)))
    return cited


def parse_references(section_body: str):
    """解析参考来源条目，返回 [(num, text, [urls]), ...]。"""
    refs = []
    for line in section_body.splitlines():
        m = RE_REF_ENTRY.match(line)
        if not m:
            continue
        num = int(m.group(1) or m.group(2))
        body = (m.group(3) or "").strip()
        urls = [u.rstrip(".,;。，；") for u in RE_URL.findall(line)]
        refs.append((num, body, urls))
    return refs


def collect_images(text: str):
    """收集正文图片（排除代码块），返回 [(alt, path, title_or_None), ...]。"""
    out = []
    for m in RE_IMG.finditer(strip_fenced(strip_frontmatter(text))):
        out.append((m.group(1).strip(), m.group(2).strip(),
                    (m.group(3) or "").strip() or None))
    return out
