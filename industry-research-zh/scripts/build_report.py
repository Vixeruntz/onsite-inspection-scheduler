#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""build_report.py — 中文 Markdown → 套用 HTML 模板 → WeasyPrint 渲染 → PDF。

industry-research-zh 技能的排版总管线，由 agent 通过命令行调用（与具体 agent 无关）：

    python scripts/build_report.py report.md -o report.pdf

要点
----
* 技能根目录、模板、字体路径全部相对 __file__ 动态解析，绝不硬编码绝对路径。
* @font-face 用【绝对 file:// 路径】注入内置 CJK 字体，与图片的 base_url 解耦，
  因此中文不掉字、图片相对路径也能正确解析。
* 自动从 Markdown 顶部 YAML 风格 frontmatter 读取封面信息（title/subtitle/author/date…）。
* 自动生成带页码的目录（WeasyPrint target-counter）。
* 自动把独立成段的图片包成 <figure>，并用 alt 文本作图注。
* 表格跨页自动重复表头、长表自动分页。

frontmatter 示例（可选，放在 .md 最顶部）：
    ---
    title: 中国新能源汽车行业研究报告
    subtitle: 2025 年市场格局、竞争态势与投资展望
    author: 行业研究团队
    org: 示例研究院
    date: 2025-06
    confidential: 内部资料，请勿外传
    ---
"""
from __future__ import annotations

import argparse
import html as html_lib
import logging
import re
import sys
from datetime import date
from pathlib import Path

import markdown
from markdown.extensions.toc import TocExtension, slugify_unicode

SKILL_ROOT = Path(__file__).resolve().parent.parent
FONT_DIR = SKILL_ROOT / "assets" / "fonts"
DEFAULT_TEMPLATE = SKILL_ROOT / "templates" / "report_template.html"

# ---------------------------------------------------------------------------
# frontmatter
# ---------------------------------------------------------------------------
_FM_RE = re.compile(r"^﻿?---[ \t]*\r?\n(.*?)\r?\n---[ \t]*\r?\n", re.DOTALL)


def split_frontmatter(text: str):
    """解析顶部 `--- ... ---` 的 key: value frontmatter，返回 (meta_dict, body)。"""
    m = _FM_RE.match(text)
    if not m:
        return {}, text
    meta = {}
    for line in m.group(1).splitlines():
        line = line.rstrip()
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip().lower()] = v.strip().strip('"').strip("'")
    return meta, text[m.end():]


# ---------------------------------------------------------------------------
# 字体：扫描 assets/fonts/ 生成 @font-face（绝对 file:// 路径）
# ---------------------------------------------------------------------------
def _family_and_weight(path: Path):
    """返回 (family_name, weight)。优先用 fontTools 读真实族名，失败则按文件名推断。"""
    name = path.stem
    low = name.lower()
    if "black" in low or "heavy" in low:
        weight = 900
    elif "extrabold" in low or "ultrabold" in low:
        weight = 800
    elif "bold" in low:
        weight = 700
    elif "semibold" in low or "demibold" in low:
        weight = 600
    elif "medium" in low:
        weight = 500
    elif "demilight" in low:
        weight = 350
    elif "light" in low:
        weight = 300
    elif "thin" in low:
        weight = 100
    else:
        weight = 400

    family = None
    try:
        from fontTools.ttLib import TTFont  # matplotlib 依赖，通常可用
        tt = TTFont(str(path), fontNumber=0, lazy=True)
        family = tt["name"].getDebugName(16) or tt["name"].getDebugName(1)
        tt.close()
    except Exception:
        # 按常见命名推断族名
        if "notosanscjk" in low or "notosans" in low and "cjk" in low:
            family = "Noto Sans CJK SC"
        elif "sourcehansans" in low:
            family = "Source Han Sans SC"
    if not family:
        family = "Noto Sans CJK SC"
    return family, weight


def build_font_face_css() -> str:
    if not FONT_DIR.is_dir():
        print("[build_report] 警告：未找到 assets/fonts/，将依赖系统 CJK 字体。", file=sys.stderr)
        return "/* 未找到内置字体，使用系统 CJK 字体兜底 */"
    files = (sorted(FONT_DIR.glob("*.otf")) + sorted(FONT_DIR.glob("*.ttf"))
             + sorted(FONT_DIR.glob("*.ttc")))
    if not files:
        print("[build_report] 警告：assets/fonts/ 为空，将依赖系统 CJK 字体。", file=sys.stderr)
        return "/* assets/fonts/ 为空，使用系统 CJK 字体兜底 */"
    rules = []
    for f in files:
        family, weight = _family_and_weight(f)
        uri = f.resolve().as_uri()  # file:///... 绝对路径，跨机器随技能位置变化而正确
        rules.append(
            f'@font-face{{font-family:"{family}";font-weight:{weight};'
            f'font-style:normal;src:url("{uri}");}}'
        )
    return "\n".join(rules)


# ---------------------------------------------------------------------------
# Markdown → HTML
# ---------------------------------------------------------------------------
def make_markdown():
    return markdown.Markdown(
        extensions=[
            "markdown.extensions.tables",
            "markdown.extensions.fenced_code",
            "markdown.extensions.attr_list",
            "markdown.extensions.def_list",
            "markdown.extensions.footnotes",
            "markdown.extensions.sane_lists",
            "markdown.extensions.md_in_html",
            TocExtension(slugify=slugify_unicode, toc_depth="1-3"),
            "pymdownx.tilde",
            "pymdownx.caret",
            "pymdownx.magiclink",  # 裸 URL 自动转超链接 → 参考来源在 PDF 里可点击
        ],
        output_format="html5",
    )


def build_toc_html(tokens, max_level=2) -> str:
    parts = []
    for t in tokens:
        lvl = t.get("level", 1)
        if lvl > max_level:
            continue
        cls = "lvl1" if lvl == 1 else "lvl2"
        name = html_lib.escape(t.get("name", ""))
        parts.append(f'    <li class="{cls}"><a href="#{t["id"]}">{name}</a></li>')
        if t.get("children"):
            parts.append(build_toc_html(t["children"], max_level))
    return "\n".join(parts)


_IMG_P_RE = re.compile(r"<p>\s*(<img\b[^>]*?>)\s*</p>", re.IGNORECASE)
_ALT_RE = re.compile(r'alt="([^"]*)"', re.IGNORECASE)
_TITLE_RE = re.compile(r'\s*title="([^"]*)"', re.IGNORECASE)


def wrap_figures(html: str) -> str:
    """独立成段的 <img> 包成 <figure>，alt 文本作 <figcaption> 图注。

    图片 title 按本技能约定写【数据源头 URL】（或 `标签|URL`），
    这里把它从 <img> 上摘下来，变成图注里可点击的“数据来源↗”超链接。
    """
    def repl(m):
        img = m.group(1)
        alt = _ALT_RE.search(img)
        cap = alt.group(1).strip() if alt else ""
        src_link = ""
        tm = _TITLE_RE.search(img)
        if tm:
            raw = html_lib.unescape(tm.group(1)).strip()
            img = img[:tm.start()] + img[tm.end():]  # 摘掉 title，避免重复语义
            label, url = "数据来源", ""
            if re.match(r"^https?://", raw, re.IGNORECASE):
                url = raw
            elif "|" in raw:
                lab, u = raw.split("|", 1)
                label, url = (lab.strip() or "数据来源"), u.strip()
            if re.match(r"^https?://", url, re.IGNORECASE):
                src_link = (f'　·　<a class="fig-src" href="{html_lib.escape(url, quote=True)}">'
                            f"{html_lib.escape(label)}↗</a>")
            elif raw:  # title 不是 URL：原样作为图注补充说明
                src_link = "　·　" + html_lib.escape(raw)
        if cap or src_link:
            return f"<figure>{img}<figcaption>{cap}{src_link}</figcaption></figure>"
        return f"<figure>{img}</figure>"
    return _IMG_P_RE.sub(repl, html)


# ---------------------------------------------------------------------------
# 引用超链接：参考来源条目加锚点，正文 [n] 变成跳转内链
# ---------------------------------------------------------------------------
_REF_HEAD_RE = re.compile(r'<h[1-6][^>]*class="[^"]*\breferences\b[^"]*"[^>]*>', re.IGNORECASE)
_CITE_TXT_RE = re.compile(r"\[(\d+(?:\s*[,，、\-–~]\s*\d+)*)\]")
_SKIP_TAGS_OPEN = re.compile(r"^<(?:pre|code|a)\b", re.IGNORECASE)
_SKIP_TAGS_CLOSE = re.compile(r"^</(?:pre|code|a)>", re.IGNORECASE)


def _add_ref_anchors(refs_html: str) -> str:
    """给参考来源 <ol> 的每个 <li> 依序加 id="ref-N" 锚点。"""
    lo = refs_html.find("<ol")
    hi = refs_html.find("</ol>", lo)
    if lo == -1 or hi == -1:
        return refs_html
    counter = 0

    def repl(_m):
        nonlocal counter
        counter += 1
        return f'<li id="ref-{counter}">'

    return refs_html[:lo] + re.sub(r"<li>", repl, refs_html[lo:hi]) + refs_html[hi:]


def link_citations(html: str) -> str:
    """把正文里的 [n] / [n,m] / [n-m] 包成指向参考来源条目的内链（PDF 中可点击跳转）。

    实现要点：按 HTML 标签切分，只改写"文本段"，绝不触碰标签属性（如 img alt）；
    跳过 <pre>/<code>（代码原样）与已有 <a>（避免嵌套链接）；
    参考来源章节本身不做改写，只加锚点。
    """
    m = _REF_HEAD_RE.search(html)
    body, refs = (html[:m.start()], html[m.start():]) if m else (html, "")
    if refs:
        refs = _add_ref_anchors(refs)

    def cite_repl(cm):
        group = cm.group(1)
        first = re.search(r"\d+", group).group(0)
        return f'<a class="cite" href="#ref-{first}">[{group}]</a>'

    parts = re.split(r"(<[^>]+>)", body)
    skip_depth = 0
    for i, part in enumerate(parts):
        if i % 2 == 1:  # 标签段
            if _SKIP_TAGS_OPEN.match(part) and not part.endswith("/>"):
                skip_depth += 1
            elif _SKIP_TAGS_CLOSE.match(part):
                skip_depth = max(0, skip_depth - 1)
        elif skip_depth == 0 and part:
            parts[i] = _CITE_TXT_RE.sub(cite_repl, part)
    return "".join(parts) + refs


# ---------------------------------------------------------------------------
# 封面信息
# ---------------------------------------------------------------------------
_META_LABELS = [
    ("org", "编制单位"), ("author", "分析师"), ("coverage", "研究范围"),
    ("date", "报告日期"), ("version", "版本"), ("confidential", "密级"),
]


def build_cover_meta(meta: dict) -> str:
    lines = []
    used = set()
    for key, label in _META_LABELS:
        if meta.get(key):
            lines.append(f"<b>{html_lib.escape(label)}</b>{html_lib.escape(meta[key])}<br>")
            used.add(key)
    # 其余未识别的自定义字段也展示出来
    skip = used | {"title", "subtitle", "footnote", "meta_title"}
    for k, v in meta.items():
        if k in skip or not v:
            continue
        lines.append(f"<b>{html_lib.escape(k)}</b>{html_lib.escape(v)}<br>")
    return "\n".join(lines)


def css_string_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace('"', '\\"')


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def build(md_path: Path, out_path: Path, template_path: Path,
          overrides: dict, toc_depth: int, html_out: Path | None) -> Path:
    raw = md_path.read_text(encoding="utf-8")
    meta, body = split_frontmatter(raw)
    meta.update({k: v for k, v in overrides.items() if v})  # CLI 覆盖 frontmatter

    md = make_markdown()
    content_html = md.convert(body)
    content_html = wrap_figures(content_html)
    content_html = link_citations(content_html)
    toc_html = build_toc_html(getattr(md, "toc_tokens", []), max_level=toc_depth)

    title = meta.get("title", md_path.stem)
    subtitle = meta.get("subtitle", "")
    meta.setdefault("date", date.today().strftime("%Y-%m"))
    cover_meta = build_cover_meta(meta)
    footnote = meta.get(
        "footnote",
        "本报告由 industry-research-zh 技能自动排版生成；"
        "全部数据与结论以正文标注的来源编号与统计口径为准，引用截止日期见各图表注释。"
        "　·　Designed by Hank Zhao",
    )

    template = template_path.read_text(encoding="utf-8")
    replacements = {
        "<!--FONT_FACE-->": build_font_face_css(),
        "<!--RUNNING_TITLE-->": css_string_escape(title),
        "<!--META_TITLE-->": html_lib.escape(title),
        "<!--COVER_TITLE-->": html_lib.escape(title),
        "<!--COVER_SUBTITLE-->": html_lib.escape(subtitle),
        "<!--COVER_META-->": cover_meta,
        "<!--COVER_FOOTNOTE-->": html_lib.escape(footnote),
        "<!--TOC-->": toc_html,
        "<!--CONTENT-->": content_html,
    }
    final_html = template
    for k, v in replacements.items():
        final_html = final_html.replace(k, v)

    if html_out:
        html_out.write_text(final_html, encoding="utf-8")
        print(f"[build_report] 中间 HTML 已写出：{html_out}", file=sys.stderr)

    # 延迟导入 WeasyPrint：报错信息更友好，且不影响 --help
    try:
        from weasyprint import HTML
    except Exception as exc:  # noqa
        print(
            "[build_report] 错误：无法导入 WeasyPrint。请先安装运行时依赖：\n"
            "  - 方案 A（推荐）：用本技能的 Dockerfile 构建并在容器内运行；\n"
            "  - 方案 B：运行本技能根目录的 setup.sh 安装系统库+字体+pip 依赖。\n"
            f"原始错误：{exc}",
            file=sys.stderr,
        )
        return None

    out_path.parent.mkdir(parents=True, exist_ok=True)
    # base_url 设为 Markdown 所在目录 → 报告里的相对图片路径（如 charts/fig1.png）可解析
    HTML(string=final_html, base_url=str(md_path.parent.resolve())).write_pdf(str(out_path))
    return out_path.resolve()


def main(argv=None):
    p = argparse.ArgumentParser(description="中文 Markdown → 专业排版中文 PDF（WeasyPrint）")
    p.add_argument("input", help="输入的中文 Markdown 报告路径")
    p.add_argument("-o", "--output", help="输出 PDF 路径（默认与输入同名 .pdf）")
    p.add_argument("--template", help="HTML 模板路径（默认技能内置模板）")
    p.add_argument("--title")
    p.add_argument("--subtitle")
    p.add_argument("--author")
    p.add_argument("--date")
    p.add_argument("--toc-depth", type=int, default=2, help="目录收录的最深标题层级（默认 2）")
    p.add_argument("--html-out", help="同时输出中间 HTML（调试用）")
    p.add_argument("--verbose", action="store_true", help="显示 WeasyPrint 详细日志")
    args = p.parse_args(argv)

    logging.basicConfig(level=logging.INFO if args.verbose else logging.ERROR)

    md_path = Path(args.input).resolve()
    if not md_path.is_file():
        p.error(f"找不到输入文件：{md_path}")
    out_path = Path(args.output).resolve() if args.output else md_path.with_suffix(".pdf")
    template_path = Path(args.template).resolve() if args.template else DEFAULT_TEMPLATE
    if not template_path.is_file():
        p.error(f"找不到模板：{template_path}")

    overrides = {
        "title": args.title, "subtitle": args.subtitle,
        "author": args.author, "date": args.date,
    }
    result = build(md_path, out_path, template_path, overrides,
                   args.toc_depth, Path(args.html_out).resolve() if args.html_out else None)
    if result is None:
        return 1
    print(result)  # 末行 = 生成 PDF 的绝对路径
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
