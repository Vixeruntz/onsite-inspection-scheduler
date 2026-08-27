#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""verify_citations.py — 引用与来源核验（出 PDF 前必须通过）。

industry-research-zh 技能的来源核验关卡，由 agent 命令行调用：

    python scripts/verify_citations.py report.md
    python scripts/verify_citations.py report.md --offline      # 仅做格式校验
    python scripts/verify_citations.py report.md --strict-url    # URL 不可达也算失败

核验项
------
1. 每条参考来源都非空（有标题/出处，不是只有编号的空引用）。
2. 参考来源编号无重复。
3. 正文每个 [n] 引用都能在参考来源中找到对应条目（无“悬空引用”）。
4. 每条来源的 URL 与每张图表的源头超链接（图片 title 里的 URL）格式合法；
   联网可用时进一步【并行】核验是否可解析/可访问，离线或被墙时自动降级为格式校验。

退出码：硬性问题（空引用 / 悬空引用 / URL 格式非法 / 编号重复）→ 1，否则 0。
URL 不可达默认仅告警；加 --strict-url 才视为失败。
解析逻辑与 validate_report.py 共享（见 _report_common.py），保证两个校验器判定一致。
"""
from __future__ import annotations

import argparse
import json
import re
import socket
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from _report_common import (
    collect_citations, collect_images, find_reference_section,
    parse_references, parse_sections, strip_frontmatter,
)

PLACEHOLDER_HOSTS = ("example.com", "example.org", "example.net", "test.com", "localhost")
UA = "Mozilla/5.0 (compatible; industry-research-zh/1.0; +citation-check)"


def has_connectivity(timeout=3.0) -> bool:
    """快速探测外网连通性（连公共 DNS:443）。失败即视为离线。"""
    for host, port in (("1.1.1.1", 443), ("8.8.8.8", 443)):
        try:
            with socket.create_connection((host, port), timeout=timeout):
                return True
        except OSError:
            continue
    return False


def check_url(url: str, timeout: float):
    """返回 (status_kind, detail)。kind ∈ ok / restricted / broken / server_error / unreachable。"""
    def _open(method):
        req = urllib.request.Request(url, method=method, headers={"User-Agent": UA})
        return urllib.request.urlopen(req, timeout=timeout)

    for method in ("HEAD", "GET"):
        try:
            with _open(method) as r:
                return ("ok", getattr(r, "status", 200))
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 405, 429):
                if method == "HEAD":
                    continue  # 换 GET 再试
                return ("restricted", e.code)
            if e.code in (404, 410):
                return ("broken", e.code)
            if e.code >= 500:
                return ("server_error", e.code)
            return ("ok", e.code)
        except (urllib.error.URLError, socket.timeout, OSError) as e:
            if method == "GET":
                return ("unreachable", str(getattr(e, "reason", e)))
            continue
    return ("unreachable", "no response")


def check_urls_parallel(items, timeout: float):
    """并行核验 [(label, url), ...]，按输入顺序返回 [(label, url, kind, detail), ...]。

    串行核验在多 URL + 长超时下最坏要等几分钟，并行后总耗时≈最慢一条。
    """
    if not items:
        return []
    with ThreadPoolExecutor(max_workers=min(8, len(items))) as ex:
        kinds = list(ex.map(lambda it: check_url(it[1], timeout), items))
    return [(label, url, kind, detail)
            for (label, url), (kind, detail) in zip(items, kinds)]


def verify(text: str, online: bool, timeout: float, strict_url: bool):
    report = {"checks": [], "passed": True, "warnings": [], "url_results": []}

    def add(name, ok, detail, hard=True):
        report["checks"].append({"name": name, "ok": bool(ok), "detail": detail, "hard": hard})
        if hard and not ok:
            report["passed"] = False

    body = strip_frontmatter(text)
    sections = parse_sections(body)
    ref_idx = find_reference_section(sections)

    if ref_idx is None:
        add("参考来源章节", False, "未找到“参考来源/参考文献”章节，无法核验来源。")
        return report
    refs = parse_references(sections[ref_idx][2])
    add("参考来源章节", bool(refs),
        f"找到参考来源章节，共解析出 {len(refs)} 条来源条目。" if refs
        else "参考来源章节存在，但未解析出任何编号条目（请用 `1. 出处 URL` 的格式）。")
    if not refs:
        return report

    # 1. 空引用
    empty = [n for n, t, _ in refs if not t]
    add("无空引用", not empty,
        "所有来源条目都有出处描述。" if not empty else f"以下编号的来源为空：{empty}。")

    # 2. 编号重复
    nums = [n for n, _, _ in refs]
    dups = sorted({n for n in nums if nums.count(n) > 1})
    add("来源编号无重复", not dups,
        "来源编号唯一。" if not dups else f"重复的来源编号：{dups}。")

    # 3. 悬空引用：正文 [n] → 必须有来源
    cited = collect_citations(sections, ref_idx)
    ref_set = set(nums)
    dangling = sorted(cited - ref_set)
    add("无悬空引用", not dangling,
        "正文每个 [n] 都能在参考来源中找到对应条目。" if not dangling
        else f"以下正文引用编号在参考来源中缺失对应条目：{dangling}。")
    unused = sorted(ref_set - cited)
    if unused:
        report["warnings"].append(f"以下来源从未被正文引用：{unused}（建议删除或在正文补引）。")

    # 4. URL 校验：参考来源 URL + 图表源头超链接（图片 title）
    all_urls = [(f"[{n}]", u) for n, _, urls in refs for u in urls]
    for i, (alt, _path, title) in enumerate(collect_images(text), 1):
        if title:
            url = title.split("|")[-1].strip()  # 支持 "标签|URL" 写法
            if url:
                all_urls.append((f"图{i}({alt[:12]})" if alt else f"图{i}", url))

    fmt_bad = [(lb, u) for lb, u in all_urls
               if not re.match(r"^https?://[^\s/]+\.[^\s/]+", u)]
    n_fig = sum(1 for lb, _ in all_urls if lb.startswith("图"))
    add("URL 格式合法", not fmt_bad,
        f"共 {len(all_urls)} 个 URL（含 {n_fig} 个图表源头链接），格式均合法。" if not fmt_bad
        else "以下 URL 格式不合法：" + "；".join(f"{lb} {u}" for lb, u in fmt_bad))

    # 占位 URL 提醒
    placeholders = [(lb, u) for lb, u in all_urls
                    if any(h in u for h in PLACEHOLDER_HOSTS)]
    if placeholders:
        report["warnings"].append(
            "检测到占位/示例 URL（请替换为真实来源）：" +
            "；".join(f"{lb} {u}" for lb, u in placeholders))

    # 联网可达性（并行；可降级）
    if not online:
        report["warnings"].append("已离线 / --offline：仅做了 URL 格式校验，未核验可访问性。")
        add("URL 可访问性", True, "离线模式：跳过网络核验（格式已校验）。", hard=False)
    else:
        checkable = [(lb, u) for lb, u in all_urls
                     if re.match(r"^https?://", u)
                     and not any(h in u for h in PLACEHOLDER_HOSTS)]
        broken, restricted, unreachable = [], [], []
        for lb, u, kind, detail in check_urls_parallel(checkable, timeout):
            report["url_results"].append({"num": lb, "url": u, "kind": kind, "detail": detail})
            if kind == "broken":
                broken.append((lb, u))
            elif kind in ("restricted", "server_error"):
                restricted.append((lb, u))
            elif kind == "unreachable":
                unreachable.append((lb, u))
        ok_url = not broken and (not unreachable or not strict_url)
        detail_lines = [f"已并行核验 {len(checkable)} 个真实 URL。"]
        if broken:
            detail_lines.append("失效(404/410)：" + "；".join(f"{lb} {u}" for lb, u in broken))
        if unreachable:
            detail_lines.append("不可达(网络/超时)：" + "；".join(f"{lb} {u}" for lb, u in unreachable))
        if restricted:
            detail_lines.append("受限/服务器错误(可能仍有效)：" + "；".join(f"{lb} {u}" for lb, u in restricted))
        add("URL 可访问性", ok_url and not broken, " ".join(detail_lines),
            hard=strict_url or bool(broken))
        if (unreachable or restricted) and not strict_url:
            report["warnings"].append("部分 URL 不可达或受限，可能为反爬/临时故障；如确属失效请更换来源。")

    return report


def render_text(report) -> str:
    lines = ["=" * 60, "  引用与来源核验 verify_citations", "=" * 60]
    for c in report["checks"]:
        icon = "✅" if c["ok"] else ("❌" if c["hard"] else "⚠️")
        lines.append(f"{icon} {c['name']}")
        for dl in str(c["detail"]).split("\n"):
            lines.append(f"    {dl}")
    if report["warnings"]:
        lines.append("-" * 60 + "\n告警：")
        for w in report["warnings"]:
            lines.append(f"  ⚠️  {w}")
    lines.append("=" * 60)
    lines.append("结果：" + ("✅ 通过（PASS）" if report["passed"] else "❌ 未通过（FAIL）"))
    lines.append("=" * 60)
    return "\n".join(lines)


def main(argv=None):
    p = argparse.ArgumentParser(description="引用与来源核验（离线自动降级为格式校验）")
    p.add_argument("input", help="待核验的 Markdown 报告")
    p.add_argument("--offline", action="store_true", help="强制仅做格式校验，不访问网络")
    p.add_argument("--strict-url", action="store_true", help="URL 不可达也视为失败")
    p.add_argument("--timeout", type=float, default=8.0, help="单个 URL 超时秒数（默认 8）")
    p.add_argument("--json", action="store_true", help="以 JSON 输出")
    args = p.parse_args(argv)

    text = Path(args.input).read_text(encoding="utf-8")
    online = (not args.offline) and has_connectivity()
    report = verify(text, online, args.timeout, args.strict_url)

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(render_text(report))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
