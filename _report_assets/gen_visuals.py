#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成「智能行业研究助手」三大能力支柱汇报所需的全部示意图。

输出目录与本脚本同级。重新生成只需：python3 gen_visuals.py
"""
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch, Polygon, Circle
from matplotlib import font_manager as fm

HERE = Path(__file__).resolve().parent
FONT_DIR = HERE.parent / "industry-research-zh" / "assets" / "fonts"
for f in FONT_DIR.glob("*.otf"):
    fm.fontManager.addfont(str(f))
plt.rcParams["font.family"] = "Noto Sans CJK SC"
plt.rcParams["axes.unicode_minus"] = False

OUT = HERE
OUT.mkdir(parents=True, exist_ok=True)

INK   = "#1F2D3D"; BLUE  = "#1F3A5F"; BLUE2 = "#2E6F95"; CYAN  = "#3B9AB2"
ORANGE= "#E07B39"; GREEN = "#4E8C57"; RED   = "#C0504D"; MUTED = "#8A97A3"
L1    = "#EEF3F8"; L2    = "#F4F7FA"; RULE  = "#D7DDE3"


def box(ax, x, y, w, h, text, fc=L1, ec=BLUE, tc=INK, fs=11,
        bold=False, rounding=0.02, lw=1.2, va="center"):
    ax.add_patch(FancyBboxPatch(
        (x, y), w, h, boxstyle=f"round,pad=0.004,rounding_size={rounding}",
        fc=fc, ec=ec, lw=lw, zorder=2))
    ax.text(x + w / 2, y + h / 2, text, ha="center", va=va, fontsize=fs,
            color=tc, fontweight="bold" if bold else "normal",
            zorder=3, linespacing=1.55)


def arrow(ax, x1, y1, x2, y2, color=BLUE2, lw=2.0, style="-|>", rad=0.0, ls="-"):
    ax.add_patch(FancyArrowPatch(
        (x1, y1), (x2, y2), arrowstyle=style, mutation_scale=16, lw=lw,
        color=color, zorder=1, connectionstyle=f"arc3,rad={rad}", linestyle=ls))


def fig(w, h):
    f, ax = plt.subplots(figsize=(w, h), dpi=200)
    ax.set_xlim(0, 100); ax.set_ylim(0, 100); ax.axis("off")
    return f, ax


def save(f, name):
    f.savefig(OUT / name, bbox_inches="tight", facecolor="white", dpi=200)
    plt.close(f)
    print("✓", name)


# ═══════════ 1. 三大痛点 ═══════════
def d_pain():
    f, ax = fig(13, 6.0)
    ax.text(50, 96, "传统 AI 生成报告的三大痛点", fontsize=16,
            fontweight="bold", color=RED, ha="center", va="top")
    ax.text(50, 90.5, "本产品针对性封装三大能力，对症解决",
            fontsize=10.5, color=MUTED, ha="center", va="top")

    pains = [
        ("信息不准\n来源不清",
         "×  靠 AI 幻觉补空，数据无处核验\n×  大量截止日期不明的陈旧信息\n×  无引用编号，读者无从追溯",
         RED, "#FDECEA"),
        ("结构松散\n质量无保障",
         "×  缺金字塔结构，结论藏在文末\n×  充斥 AI 套话（值得注意的是…）\n×  重复啰嗦，无质检关把门",
         ORANGE, "#FEF4EC"),
        ("排版粗糙\n无法交付",
         "×  Markdown 手动转 PDF 字体掉字\n×  图表中文乱码，缺来源标注\n×  版式不统一，难以正式汇报",
         CYAN, "#E7F4F8"),
    ]
    pw, gap = 27, 4.5
    x0 = (100 - 3 * pw - 2 * gap) / 2
    for i, (title, detail, ec, fc) in enumerate(pains):
        x = x0 + i * (pw + gap); y, h = 20, 62
        ax.add_patch(FancyBboxPatch(
            (x, y), pw, h, boxstyle="round,pad=0.004,rounding_size=0.025",
            fc=fc, ec=ec, lw=1.8, zorder=2))
        ax.text(x + pw / 2, y + h - 7, title, ha="center", va="center",
                fontsize=13.5, color=ec, fontweight="bold", zorder=3, linespacing=1.5)
        ax.plot([x + 3, x + pw - 3], [y + h - 13.5] * 2, color=ec, lw=0.8, alpha=0.5, zorder=3)
        ax.text(x + pw / 2, y + h - 14, detail, ha="center", va="top",
                fontsize=9.0, color=INK, zorder=3, linespacing=1.7)

    ax.annotate("", xy=(94, 11), xytext=(6, 11),
                arrowprops=dict(arrowstyle="-|>", color=BLUE2, lw=2.2, mutation_scale=18))
    ax.text(50, 11, "智能行业研究助手 · 三大能力支柱 → 一键出稿",
            ha="center", va="center", fontsize=10.5, color=BLUE2, fontweight="bold")
    save(f, "pillar_pain.png")


# ═══════════ 2. 三大支柱总览 ═══════════
def d_overview():
    f, ax = fig(14, 7)
    ax.text(50, 96, "智能行业研究助手 · 三大能力支柱", fontsize=17,
            fontweight="bold", color=BLUE, ha="center", va="top")
    ax.text(50, 90.5, "端到端封装：从课题输入到咨询级 PDF，无需人工干预",
            fontsize=11, color=MUTED, ha="center", va="top")

    pillars = [
        ("01", "信息获取", BLUE, "#E8EEF6", "AI 驱动爬虫工具\n广泛 · 高效 · 可溯源",
         ["Tavily AI 检索 API", "英文优先策略", "来源可信度分级", "多源交叉验证"]),
        ("02", "专业写作", BLUE2, "#EAF2F8", "咨询研究方法论\n结构 · 严谨 · 有据",
         ["金字塔 / MECE / SCQA", "三道自动质检关", "结论必带引用编号", "文风冷静中立专业"]),
        ("03", "排版渲染", CYAN, "#E7F4F8", "图表与 PDF 交付\n自动 · 美观 · 专业",
         ["make_chart.py 自动出图", "中文不乱码（内置字体）", "WeasyPrint → PDF", "图注含数据来源链接"]),
    ]
    pw, gap = 28, 3
    x0 = (100 - 3 * pw - 2 * gap) / 2
    for i, (nm, title, ec, fc, sub, bullets) in enumerate(pillars):
        x = x0 + i * (pw + gap); yc, hc_ = 14, 68
        ax.add_patch(FancyBboxPatch(
            (x, yc), pw, hc_, boxstyle="round,pad=0.004,rounding_size=0.025",
            fc=fc, ec=ec, lw=2.0, zorder=2))
        ax.add_patch(Circle((x + pw / 2, yc + hc_ - 8), 5.2, fc=ec, ec="none", zorder=4))
        ax.text(x + pw / 2, yc + hc_ - 8, nm, ha="center", va="center",
                fontsize=11, color="white", fontweight="bold", zorder=5)
        ax.text(x + pw / 2, yc + hc_ - 18, title, ha="center", va="center",
                fontsize=15, color=ec, fontweight="bold", zorder=3)
        ax.text(x + pw / 2, yc + hc_ - 28, sub, ha="center", va="center",
                fontsize=9.5, color=MUTED, zorder=3, linespacing=1.5)
        ax.plot([x + 3, x + pw - 3], [yc + hc_ - 34.5] * 2, color=ec, lw=0.8, alpha=0.4, zorder=3)
        for j, bt in enumerate(bullets):
            by = yc + hc_ - 43 - j * 8.5
            ax.text(x + 5.5, by, "·", ha="center", va="center",
                    fontsize=13, color=ec, fontweight="bold", zorder=3)
            ax.text(x + 7.5, by, bt, ha="left", va="center", fontsize=9.2, color=INK, zorder=3)

    ax.annotate("", xy=(95, 7), xytext=(5, 7),
                arrowprops=dict(arrowstyle="-|>", color=BLUE2, lw=2.2, mutation_scale=18))
    ax.text(50, 7, "课题输入 → 信息获取 → 专业写作 → 排版渲染 → PDF 交付",
            ha="center", va="center", fontsize=10, color=BLUE2)
    save(f, "pillar_overview.png")


# ═══════════ 3. 信息获取 ═══════════
def d_info():
    f, ax = fig(13, 6.5)
    ax.text(50, 96.5, "能力一 · 信息获取", fontsize=16, fontweight="bold",
            color=BLUE, ha="center", va="top")
    ax.text(50, 90.5, "AI 驱动的爬虫工具 + 结构化检索，广泛高效获取可追溯一手信息",
            fontsize=10.5, color=MUTED, ha="center", va="top")

    ax.text(8, 82, "输入", fontsize=10, color=MUTED, ha="center")
    box(ax, 2, 68, 12, 11, "研究课题\n（自然语言）", fc="#E8EEF6", ec=BLUE,
        fs=10, bold=True, rounding=0.03)
    arrow(ax, 14, 73.5, 19, 73.5, lw=2.0)

    ax.text(27, 82, "检索策略", fontsize=10, color=MUTED, ha="center")
    box(ax, 19, 68, 16, 11, "英文检索优先\n拆解子问题清单\n构造精准检索式",
        fc=L2, ec=BLUE2, fs=9.5, rounding=0.03)
    arrow(ax, 35, 73.5, 40, 73.5, lw=2.0)

    ax.text(55, 82, "数据源（多路并行）", fontsize=10, color=MUTED, ha="center")
    sources = [
        ("Tavily AI 检索 API\n面向 AI 优化，结构化结果\n可直接引用", BLUE, "#E8EEF6"),
        ("Agent 联网浏览\n原生 Web 抓取能力\n获取最新动态", BLUE2, "#EAF2F8"),
        ("权威机构文献\n统计局·央行·行业协会\n公司财报·学术论文", CYAN, "#E7F4F8"),
    ]
    sw, sgap, sy_top, sy_h = 19, 1.5, 79, 11
    sx0 = (100 - (len(sources) * sw + (len(sources) - 1) * sgap)) / 2
    for i, (txt, ec, fc) in enumerate(sources):
        sx = sx0 + i * (sw + sgap)
        box(ax, sx, sy_top - sy_h, sw, sy_h, txt, fc=fc, ec=ec, fs=8.8, rounding=0.04)
        ax.add_patch(FancyArrowPatch((37, 73.5), (sx + sw / 2, sy_top),
                                     arrowstyle="-|>", mutation_scale=12, lw=1.4,
                                     color=ec, zorder=1))

    ax.text(50, 54, "汇聚", fontsize=8.5, color=MUTED, ha="center")
    arrow(ax, 50, 57, 50, 51, color=BLUE, lw=2.2)
    box(ax, 20, 38, 60, 12,
        "来源可信度分级与交叉验证\n一级（统计局/央行/财报）→ 二级（研究机构）→ 三级（媒体/博客）\n"
        "同一数据点 ≥2 个独立来源才入结论，口径差异显式标注",
        fc=L1, ec=BLUE2, fs=9.5, rounding=0.03)
    arrow(ax, 50, 38, 50, 31, color=BLUE, lw=2.2)
    box(ax, 22, 18, 56, 12,
        "结构化研究素材 · 全部标注来源编号与 URL\n可直接传入写作阶段 → 每条引用全程可追溯、可点击直达",
        fc="#E8EEF6", ec=BLUE, fs=10, rounding=0.03)
    ax.text(50, 15.5, "输出：可追溯的结构化素材", fontsize=9, color=MUTED, ha="center")
    save(f, "pillar_info.png")


# ═══════════ 4. 专业写作 ═══════════
def d_writing():
    f, ax = fig(14, 7)
    ax.text(50, 96.5, "能力二 · 专业写作", fontsize=16, fontweight="bold",
            color=BLUE2, ha="center", va="top")
    ax.text(50, 90.5, "咨询研究方法论内化为流程纪律，三道质检关把守出口",
            fontsize=10.5, color=MUTED, ha="center", va="top")

    ax.text(22, 85, "写作方法论（阶段 3）", fontsize=11, fontweight="bold",
            color=BLUE2, ha="center")
    methods = [
        ("金字塔原理", "结论先行\n全文 / 章 / 段三级递进"),
        ("MECE 原则", "分类不重不漏\n大纲先过 MECE 检查"),
        ("SCQA 开篇", "情境→冲突→问题→答案\n三句话内入题"),
        ("So-what 检验", "图表数据后\n必跟「意味着什么」解读"),
    ]
    my0, mh, mgap = 79, 10.5, 1.5
    for i, (title, detail) in enumerate(methods):
        my = my0 - i * (mh + mgap)
        box(ax, 4, my - mh, 36, mh, f"▪ {title}\n{detail}",
            fc=L2, ec=BLUE2, fs=9.2, rounding=0.03)

    ax.text(73, 85, "三道自动质检关（阶段 6）", fontsize=11, fontweight="bold",
            color=ORANGE, ha="center")
    gates = [
        ("结构关  validate_report.py", "字数 ≥ 10000\n章节齐全·引用连续\n图表含来源 URL"),
        ("来源关  verify_citations.py", "来源非空·无悬空引用\nURL 在线核验可达\n离线自动降级为格式校验"),
        ("文风关  check_style.py", "无啰嗦重复·无 AI 套话\n冷静中立专业\n数字标点规范"),
    ]
    for i, (title, detail) in enumerate(gates):
        gy = my0 - i * (mh + mgap)
        box(ax, 52, gy - mh, 42, mh, f"✓  {title}\n{detail}",
            fc="#FEF4EC", ec=ORANGE, fs=9.0, rounding=0.03)

    ax.plot([50, 50], [20, 83], color=RULE, lw=1.2, linestyle="--", zorder=1)
    box(ax, 4, 7, 92, 10,
        "每个关键结论紧跟 [n] 引用编号 → 参考来源章节 → 含 URL · 作者 · 日期\n"
        "脚注锚点双向可跳转，读者可从正文一键直达来源原文，报告全程可审计",
        fc="#E8EEF6", ec=BLUE, fs=9.8, rounding=0.03)
    ax.text(50, 5.5, "来源可追溯是咨询交付物区别于普通 AI 生成内容的核心标志",
            fontsize=9, color=MUTED, ha="center")
    save(f, "pillar_writing.png")


# ═══════════ 5. 排版渲染 ═══════════
def d_render():
    f, ax = fig(13, 6.2)
    ax.text(50, 96.5, "能力三 · 排版渲染", fontsize=16, fontweight="bold",
            color=CYAN, ha="center", va="top")
    ax.text(50, 91, "数据图表自动生成 + 中文 PDF 专业交付，开箱即用无需手动排版",
            fontsize=10.5, color=MUTED, ha="center", va="top")

    stages = [
        ("研究数据\n与指标", "#E8EEF6", BLUE),
        ("charts.json\n图表规格", "#EAF2F8", BLUE2),
        ("make_chart.py\n自动出图", "#EAF2F8", BLUE2),
        ("PNG 图表\n中文不乱码", "#E7F4F8", CYAN),
        ("report.md\n含图片引用", "#E7F4F8", CYAN),
        ("build_report.py\nWeasyPrint", "#E7F4F8", CYAN),
        ("专业 PDF\n图注含来源链", "#E8EEF6", BLUE),
    ]
    n, bw, bgap = len(stages), 11.5, 1.2
    sx0 = (100 - (n * bw + (n - 1) * bgap)) / 2
    sy, bh = 55, 16
    for i, (label, fc, ec) in enumerate(stages):
        sx = sx0 + i * (bw + bgap)
        box(ax, sx, sy, bw, bh, label, fc=fc, ec=ec, fs=9, rounding=0.04, lw=1.4)
        if i < n - 1:
            arrow(ax, sx + bw, sy + bh / 2, sx + bw + bgap, sy + bh / 2, color=MUTED, lw=1.8)

    feats = [
        (1, "6 种图表类型\n折线·柱·条·饼·散点·面积", BLUE2),
        (2, "内置思源黑体\nCJK 字体开箱可用", CYAN),
        (5, "封面·目录·页码\n长表格自动分页", CYAN),
        (6, "外部链接可点击\n全程 23+ 来源可达", BLUE),
    ]
    for idx, ft, fc in feats:
        fx = sx0 + idx * (bw + bgap) + bw / 2
        ax.annotate(ft, xy=(fx, sy), xytext=(fx, sy - 10), ha="center", va="top",
                    fontsize=8.2, color=fc, linespacing=1.5,
                    arrowprops=dict(arrowstyle="-", color=fc, lw=0.8))

    metrics = [("图表生成", "0.6 秒 / 5 张"), ("PDF 渲染", "~1 秒 / 23 页"),
               ("总流程", "<10 秒 端到端"), ("中文字数", "≥ 10,000 字"),
               ("外部来源", "≥ 12 条可达 URL")]
    mx0, mw, mh, mgap = 4, 17.5, 10, 1.5
    for i, (label, val) in enumerate(metrics):
        box(ax, mx0 + i * (mw + mgap), 5, mw, mh, f"{val}\n{label}",
            fc=L2, ec=RULE, fs=9.5, rounding=0.03, lw=0.8)
    save(f, "pillar_render.png")


# ═══════════ 6. 金字塔原理 ═══════════
def d_pyramid():
    f, ax = fig(6, 3.9)
    ax.text(50, 97, "金字塔原理：结论先行，逐层支撑", fontsize=12,
            fontweight="bold", color=BLUE, ha="center", va="top")

    # 顶层
    ax.add_patch(Polygon([(50, 84), (34, 62), (66, 62)], closed=True,
                         fc="#E8EEF6", ec=BLUE, lw=1.6, zorder=2))
    ax.text(50, 71, "核心判断\n一句话", ha="center", va="center",
            fontsize=9.5, color=BLUE, fontweight="bold", zorder=3, linespacing=1.4)
    # 中层
    ax.add_patch(Polygon([(34, 60), (66, 60), (74, 38), (26, 38)], closed=True,
                         fc="#EAF2F8", ec=BLUE2, lw=1.5, zorder=2))
    ax.text(50, 49, "各章结论", ha="center", va="center",
            fontsize=10, color=BLUE2, fontweight="bold", zorder=3)
    # 底层
    ax.add_patch(Polygon([(26, 36), (74, 36), (82, 12), (18, 12)], closed=True,
                         fc="#E7F4F8", ec=CYAN, lw=1.5, zorder=2))
    ax.text(50, 24, "数据 · 论证 · 引用来源", ha="center", va="center",
            fontsize=9.5, color=CYAN, fontweight="bold", zorder=3)

    ax.annotate("", xy=(88, 16), xytext=(88, 80),
                arrowprops=dict(arrowstyle="-|>", color=MUTED, lw=1.4, mutation_scale=13))
    ax.text(91, 48, "论\n证\n展\n开", fontsize=8, color=MUTED,
            ha="center", va="center", linespacing=1.6)
    ax.text(9, 48, "阅\n读\n顺\n序", fontsize=8, color=MUTED,
            ha="center", va="center", linespacing=1.6)
    ax.annotate("", xy=(12, 16), xytext=(12, 80),
                arrowprops=dict(arrowstyle="-|>", color=BLUE, lw=1.4, mutation_scale=13))
    save(f, "pyramid.png")


# ═══════════ 7. 三道质检关 ═══════════
def d_gates():
    f, ax = fig(13, 5.1)
    ax.text(50, 95, "三道质检关：一键串跑，全过才放行", fontsize=15,
            fontweight="bold", color=BLUE, ha="center", va="top")
    ax.text(50, 87, "确定性脚本判定，任一不过自动打回并输出逐行修复指令",
            fontsize=10, color=MUTED, ha="center", va="top")

    box(ax, 2, 55, 13, 16, "报告初稿\nreport.md", fc=L2, ec=MUTED, fs=9.5, rounding=0.04)
    arrow(ax, 15, 63, 20, 63, lw=2.0)

    gates = [
        ("结构关", "validate_report.py",
         "字数 ≥ 10000\n章节齐全\n引用编号连续\n图表带来源 URL", ORANGE),
        ("来源关", "verify_citations.py",
         "来源列表非空\n无悬空引用\nURL 在线探活\n离线降级校验", ORANGE),
        ("文风关", "check_style.py",
         "无重复啰嗦\n无 AI 套话\n冷静中立专业\n数字标点规范", ORANGE),
    ]
    gw, ggap, gx0, gy, gh = 20, 2.5, 20, 47, 32
    for i, (name, script, detail, ec) in enumerate(gates):
        gx = gx0 + i * (gw + ggap)
        box(ax, gx, gy, gw, gh, "", fc="#FEF4EC", ec=ec, lw=1.6, rounding=0.03)
        ax.text(gx + gw / 2, gy + gh - 5, name, ha="center", va="center",
                fontsize=12, color=ec, fontweight="bold", zorder=3)
        ax.text(gx + gw / 2, gy + gh - 10.5, script, ha="center", va="center",
                fontsize=7.8, color=MUTED, zorder=3)
        ax.plot([gx + 2.5, gx + gw - 2.5], [gy + gh - 13.5] * 2,
                color=ec, lw=0.7, alpha=0.5, zorder=3)
        ax.text(gx + gw / 2, gy + gh - 15.5, detail, ha="center", va="top",
                fontsize=8.5, color=INK, zorder=3, linespacing=1.7)
        if i < 2:
            arrow(ax, gx + gw, gy + gh / 2, gx + gw + ggap, gy + gh / 2, color=ORANGE, lw=1.8)

    last_x = gx0 + 2 * (gw + ggap) + gw
    arrow(ax, last_x, gy + gh / 2, last_x + 4, gy + gh / 2, color=GREEN, lw=2.2)
    box(ax, last_x + 4, 55, 12, 16, "三关全过\n出 PDF", fc="#EAF5EC", ec=GREEN,
        fs=9.5, bold=True, rounding=0.04)

    # 回炉箭头
    arrow(ax, 50, gy, 50, 30, color=RED, lw=1.8, ls="--")
    ax.text(50, 26, "任一关未过 → 按行号修复指令回炉重改",
            fontsize=9.5, color=RED, ha="center", va="center", fontweight="bold")
    arrow(ax, 40, 24, 8.5, 24, color=RED, lw=1.6, ls="--")
    arrow(ax, 8.5, 24, 8.5, 55, color=RED, lw=1.6, ls="--")
    save(f, "gates.png")


if __name__ == "__main__":
    d_pain(); d_overview(); d_info(); d_writing()
    d_render(); d_pyramid(); d_gates()
    print("\n全部 7 张图生成完毕 →", OUT)
