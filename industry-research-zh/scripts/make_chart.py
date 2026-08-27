#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""make_chart.py — 数据规格(JSON) → matplotlib 图 → PNG（中文标签不乱码）。

本脚本是 industry-research-zh 技能的一部分，由 agent 通过命令行调用，与具体 agent 无关：

    python scripts/make_chart.py --spec chart.json --outdir <报告所在目录>
    echo '<json>' | python scripts/make_chart.py --spec - --outdir .
    python scripts/make_chart.py --demo --out /tmp/demo.png     # 自检 / 演示

设计要点
--------
* 字体路径相对“技能根目录”动态解析（assets/fonts/），绝不硬编码绝对路径，
  因此技能被安装到 ~/.claude/skills、~/.codex/skills、~/.hermes/skills 或项目目录都能工作。
* 强制注册随技能打包的 Noto Sans CJK SC（思源黑体同源）并设置 axes.unicode_minus=False，
  确保中文标签与负号在任意机器上都不乱码、不出现“豆腐块”。
* 成功后把所生成 PNG 的【绝对路径】打印到 stdout 末行，方便流水线 / agent 在 Markdown 里引用。

支持的图表类型 (spec["type"])
-----------------------------
line | bar | barh | grouped_bar | stacked_bar | area | pie | combo

combo = 主轴柱状 + 次轴折线（常用于“规模 + 增速”这类金融指标双轴图）。

JSON 规格示例见技能内 references/chart-generation.md。
"""
from __future__ import annotations

import argparse
import json
import sys
import unicodedata
from pathlib import Path

import matplotlib

matplotlib.use("Agg")  # 无显示环境（服务器 / 容器 / agent 沙箱）也能出图
import matplotlib.pyplot as plt
from matplotlib import font_manager as fm
from matplotlib.ticker import FuncFormatter, MaxNLocator

# ---------------------------------------------------------------------------
# 路径解析：scripts/ 的上一级即技能根目录
# ---------------------------------------------------------------------------
SKILL_ROOT = Path(__file__).resolve().parent.parent
FONT_DIR = SKILL_ROOT / "assets" / "fonts"

# 专业咨询报告配色（蓝为主，暖橙/砖红点缀），尽量做到打印与投影都清晰
PALETTE = [
    "#1f3a5f", "#2e6f95", "#3b9ab2", "#e07b39",
    "#c0504d", "#6e9b34", "#7a6f9b", "#b0852f",
    "#4f81a3", "#9c4f2f",
]


_FONTS_LOADED = False


def load_cjk_font() -> str:
    """注册技能内置 CJK 字体并设置全局 rcParams，返回字体族名。

    若内置字体缺失（例如用户尚未运行 setup.sh / 未下载字体），
    则退回到系统中可能存在的常见 CJK 字体，并在 stderr 给出提示，
    保证脚本不因字体缺失而直接崩溃。
    进程内只注册一次（一个 spec 出多张图时避免重复扫描字体目录）。
    """
    global _FONTS_LOADED
    if _FONTS_LOADED:
        return plt.rcParams["font.sans-serif"][0]
    registered = []
    if FONT_DIR.is_dir():
        for otf in sorted(FONT_DIR.glob("*.otf")) + sorted(FONT_DIR.glob("*.ttf")) + sorted(FONT_DIR.glob("*.ttc")):
            try:
                fm.fontManager.addfont(str(otf))
                registered.append(otf)
            except Exception as exc:  # 单个字体损坏不应中断整体
                print(f"[make_chart] 警告：注册字体失败 {otf.name}: {exc}", file=sys.stderr)

    family = None
    # 优先使用内置 Noto/思源
    for cand in registered:
        try:
            family = fm.FontProperties(fname=str(cand)).get_name()
            break
        except Exception:
            continue

    fallbacks = [
        "Noto Sans CJK SC", "Source Han Sans SC", "Source Han Sans CN",
        "PingFang SC", "Microsoft YaHei", "WenQuanYi Zen Hei",
        "Heiti SC", "SimHei", "Arial Unicode MS",
    ]
    chosen = family or fallbacks[0]
    if family is None:
        print(
            "[make_chart] 警告：assets/fonts/ 下未找到内置 CJK 字体，"
            "将尝试系统字体。若中文乱码，请先运行 setup.sh 下载字体。",
            file=sys.stderr,
        )

    plt.rcParams["font.family"] = "sans-serif"
    # 把选定字体放到首位，再叠加候选，避免单一字体缺字
    plt.rcParams["font.sans-serif"] = [chosen] + [f for f in fallbacks if f != chosen]
    plt.rcParams["axes.unicode_minus"] = False  # 关键：用普通连字符显示负号，避免方块
    plt.rcParams["figure.autolayout"] = False
    plt.rcParams["savefig.dpi"] = 160
    plt.rcParams["font.size"] = 12
    _FONTS_LOADED = True
    return chosen


def _style_axes(ax, spec):
    """统一的坐标轴美化：去掉上/右边框，画淡色 y 网格。"""
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_color("#888")
    ax.spines["bottom"].set_color("#888")
    if spec.get("grid", True):
        ax.grid(axis="y", color="#dddddd", linewidth=0.8, zorder=0)
        ax.set_axisbelow(True)
    if spec.get("percent"):
        ax.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:g}%"))
    if spec.get("ylim"):
        ax.set_ylim(spec["ylim"])


def _series_color(series, i):
    return series.get("color") or PALETTE[i % len(PALETTE)]


def _wrap_source(text: str, figsize) -> list:
    """把图底来源行按图宽自动换行（CJK 按双宽计），最多 3 行。

    source + source_url 拼接后单行可能超出图宽导致与坐标轴文字重叠，
    这里按字符宽度预算折行，配合动态底边距彻底消除重叠。
    """
    budget = max(40, int(figsize[0] * 14))  # 每行可容纳的"半角单位"数（8.5pt 字号经验值）
    lines, cur, cur_w = [], "", 0
    for ch in str(text):
        w = 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1
        if cur_w + w > budget and cur:
            lines.append(cur)
            cur, cur_w = ch, w
        else:
            cur += ch
            cur_w += w
    if cur:
        lines.append(cur)
    return lines[:3]


def _add_headroom(ax, ratio=0.08):
    """给 y 轴顶部留出余量，防止柱顶数值标签/折线峰值顶到标题或边框。"""
    lo, hi = ax.get_ylim()
    if hi > lo:
        ax.set_ylim(lo, hi + (hi - lo) * ratio)


def _add_value_labels(ax, bars, fmt="{:g}", target=None):
    """柱顶数值标签。combo 图须传 target=次轴：matplotlib 的 zorder 只在
    同一 Axes 内生效，twinx 的次轴整体画在主轴之后——标签若留在主轴上，
    无论 zorder 多大都会被次轴的折线压住。挂到次轴并用主轴坐标系定位即可。"""
    host = target if target is not None else ax
    for rect in bars:
        h = rect.get_height()
        host.annotate(
            fmt.format(h),
            xy=(rect.get_x() + rect.get_width() / 2, h), xycoords=ax.transData,
            xytext=(0, 3), textcoords="offset points",
            ha="center", va="bottom", fontsize=9, color="#333", zorder=8,
            # 半透明白底：折线穿过柱顶时数值标签依然可读
            bbox=dict(boxstyle="round,pad=0.15", fc="white", ec="none", alpha=0.75),
        )


# ---------------------------------------------------------------------------
# 各图表类型的绘制
# ---------------------------------------------------------------------------
def draw_line(ax, spec):
    x = spec["x"]
    for i, s in enumerate(spec["series"]):
        ax.plot(x, s["data"], marker="o", markersize=4, linewidth=2.2,
                color=_series_color(s, i), label=s.get("name", f"系列{i+1}"), zorder=3)
    ax.set_xticks(range(len(x)))
    ax.set_xticklabels(x)


def draw_area(ax, spec):
    x = spec["x"]
    for i, s in enumerate(spec["series"]):
        ax.fill_between(range(len(x)), s["data"], color=_series_color(s, i),
                        alpha=0.25, zorder=2)
        ax.plot(range(len(x)), s["data"], linewidth=2.2,
                color=_series_color(s, i), label=s.get("name", f"系列{i+1}"), zorder=3)
    ax.set_xticks(range(len(x)))
    ax.set_xticklabels(x)


def draw_bar(ax, spec):
    x = spec["x"]
    s = spec["series"][0]
    bars = ax.bar(range(len(x)), s["data"], color=_series_color(s, 0),
                  width=0.62, zorder=3, label=s.get("name"))
    ax.set_xticks(range(len(x)))
    ax.set_xticklabels(x)
    if spec.get("value_labels"):
        _add_value_labels(ax, bars)


def draw_barh(ax, spec):
    x = spec["x"]
    s = spec["series"][0]
    ax.barh(range(len(x)), s["data"], color=_series_color(s, 0), height=0.62, zorder=3)
    ax.set_yticks(range(len(x)))
    ax.set_yticklabels(x)
    ax.invert_yaxis()
    ax.grid(axis="x", color="#dddddd", linewidth=0.8, zorder=0)
    ax.grid(axis="y", visible=False)


def draw_grouped_bar(ax, spec):
    x = spec["x"]
    series = spec["series"]
    n = len(series)
    total_w = 0.78
    bw = total_w / max(n, 1)
    idx = range(len(x))
    for i, s in enumerate(series):
        offs = -total_w / 2 + bw / 2 + i * bw
        positions = [j + offs for j in idx]
        ax.bar(positions, s["data"], width=bw * 0.94, color=_series_color(s, i),
               label=s.get("name", f"系列{i+1}"), zorder=3)
    ax.set_xticks(list(idx))
    ax.set_xticklabels(x)


def draw_stacked_bar(ax, spec):
    x = spec["x"]
    bottoms = [0] * len(x)
    for i, s in enumerate(spec["series"]):
        ax.bar(range(len(x)), s["data"], bottom=bottoms, width=0.62,
               color=_series_color(s, i), label=s.get("name", f"系列{i+1}"), zorder=3)
        bottoms = [b + d for b, d in zip(bottoms, s["data"])]
    ax.set_xticks(range(len(x)))
    ax.set_xticklabels(x)


def draw_pie(ax, spec):
    labels = spec["x"]
    data = spec["series"][0]["data"]
    colors = [PALETTE[i % len(PALETTE)] for i in range(len(labels))]
    wedges, _texts, autotexts = ax.pie(
        data, labels=labels, colors=colors, autopct="%1.1f%%",
        startangle=90, counterclock=False,
        wedgeprops=dict(width=0.42, edgecolor="white", linewidth=1.5),
        pctdistance=0.78,
    )
    for at in autotexts:
        at.set_color("white")
        at.set_fontsize(10)
    ax.axis("equal")


def draw_combo(ax, spec):
    """主轴柱状（规模） + 次轴折线（增速/比率）。"""
    x = spec["x"]
    prim = spec["series"]
    s0 = prim[0]
    bars = ax.bar(range(len(x)), s0["data"], color=_series_color(s0, 0),
                  width=0.6, zorder=3, label=s0.get("name"))
    ax.set_xticks(range(len(x)))
    ax.set_xticklabels(x)

    ax2 = ax.twinx()
    ax2.spines["top"].set_visible(False)
    for i, s in enumerate(spec.get("secondary_series", [])):
        ax2.plot(range(len(x)), s["data"], marker="o", markersize=5, linewidth=2.4,
                 color=_series_color(s, i + 1), label=s.get("name", f"次轴{i+1}"), zorder=4)
    if spec.get("y2label"):
        ax2.set_ylabel(spec["y2label"])
    if spec.get("percent_secondary", True):
        ax2.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:g}%"))
    if spec.get("value_labels"):  # 折线画完后再加标签，挂到次轴 → 标签盖在折线之上
        _add_value_labels(ax, bars, target=ax2)
    # 合并双轴图例
    h1, l1 = ax.get_legend_handles_labels()
    h2, l2 = ax2.get_legend_handles_labels()
    if h1 or h2:
        ax.legend(h1 + h2, l1 + l2, loc="upper left", frameon=False, fontsize=10)
    return ax2


DISPATCH = {
    "line": draw_line, "area": draw_area, "bar": draw_bar, "barh": draw_barh,
    "grouped_bar": draw_grouped_bar, "stacked_bar": draw_stacked_bar,
    "pie": draw_pie, "combo": draw_combo,
}


def render(spec: dict, outdir: Path) -> Path:
    load_cjk_font()
    ctype = spec.get("type", "bar")
    if ctype not in DISPATCH:
        raise ValueError(f"未知图表类型: {ctype}；可用: {', '.join(DISPATCH)}")

    figsize = spec.get("figsize", [8.2, 4.6])
    dpi = spec.get("dpi", 160)
    fig, ax = plt.subplots(figsize=figsize, dpi=dpi)

    handled_legend = False
    ax2 = None
    if ctype == "combo":
        ax2 = DISPATCH[ctype](ax, spec)
        handled_legend = True
    else:
        DISPATCH[ctype](ax, spec)

    rotated = False
    if ctype != "pie":
        _style_axes(ax, spec)
        if spec.get("xlabel"):
            ax.set_xlabel(spec["xlabel"])
        if spec.get("ylabel"):
            ax.set_ylabel(spec["ylabel"])
        # x 轴标签较多时旋转，避免重叠
        if isinstance(spec.get("x"), list) and len(spec["x"]) > 8 and ctype not in ("barh",):
            rotated = True
            for lbl in ax.get_xticklabels():
                lbl.set_rotation(35)
                lbl.set_ha("right")
        # 数值标签/折线峰值的头部余量（显式指定 ylim 时尊重作者设置）
        if not spec.get("ylim") and (spec.get("value_labels") or ctype in ("line", "area", "combo")):
            _add_headroom(ax, 0.08)
        if ax2 is not None:
            _add_headroom(ax2, 0.06)

    if spec.get("title"):
        ax.set_title(spec["title"], fontsize=15, fontweight="bold", pad=12, color="#1f2d3d")

    # 图例
    show_legend = spec.get("legend")
    if show_legend is None:
        show_legend = len(spec.get("series", [])) > 1 and ctype != "pie"
    if show_legend and not handled_legend and ctype != "pie":
        ax.legend(loc="best", frameon=False, fontsize=10)

    # 数据来源 / 口径 / 截止日期 标注（金融指标图强烈建议填写）
    # source_url：把源头 URL 打印在图底（印刷可见）；可点击的超链接由报告里
    # 图片 title 承载（见 chart-generation.md），二者配套使用。
    # 防重叠：来源行按图宽自动换行，底边距随行数 / 标签旋转 / xlabel 动态加大。
    src_text = spec.get("source", "")
    if spec.get("source_url"):
        src_text = (src_text + "　" if src_text else "数据来源：") + str(spec["source_url"])
    src_lines = _wrap_source(src_text, figsize) if src_text else []
    bottom_pad = (0.11 + 0.05 * len(src_lines)
                  + (0.05 if rotated else 0)
                  + (0.03 if spec.get("xlabel") else 0))
    bottom_pad = min(bottom_pad, 0.36)
    fig.subplots_adjust(bottom=bottom_pad, top=0.88, left=0.10, right=0.92 if ax2 else 0.96)
    if src_lines:
        fig.text(0.01, 0.015, "\n".join(src_lines), ha="left", va="bottom",
                 fontsize=8.5, color="#8a8a8a", linespacing=1.45)

    # 解析输出路径
    out = spec.get("output", "chart.png")
    out_path = Path(out)
    if not out_path.is_absolute():
        out_path = (outdir / out_path).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out_path, dpi=dpi, facecolor="white", bbox_inches=None)
    plt.close(fig)
    return out_path


DEMO_SPEC = {
    "type": "combo",
    "title": "示例：某行业市场规模与同比增速（2019–2024）",
    "x": ["2019", "2020", "2021", "2022", "2023", "2024"],
    "series": [{"name": "市场规模（亿元）", "data": [820, 760, 1180, 1520, 1880, 2240]}],
    "secondary_series": [{"name": "同比增速", "data": [12.5, -7.3, 55.3, 28.8, 23.7, 19.1]}],
    "ylabel": "市场规模（亿元）",
    "y2label": "同比增速",
    "value_labels": True,
    "source": "数据来源：示例数据，口径为出货额，统计截止 2024-12-31。",
}


def main(argv=None):
    p = argparse.ArgumentParser(description="数据规格(JSON) → 中文不乱码的图表 PNG")
    p.add_argument("--spec", help="JSON 规格文件路径；用 '-' 表示从 stdin 读取")
    p.add_argument("--outdir", default=".", help="相对 output 路径的基准目录（默认当前目录）")
    p.add_argument("--demo", action="store_true", help="生成内置示例图（用于自检）")
    p.add_argument("--out", help="配合 --demo 指定输出 PNG 路径")
    args = p.parse_args(argv)

    outdir = Path(args.outdir).resolve()
    outdir.mkdir(parents=True, exist_ok=True)

    if args.demo:
        spec = dict(DEMO_SPEC)
        if args.out:
            spec["output"] = args.out
        else:
            spec["output"] = "demo_chart.png"
        path = render(spec, outdir)
        print(path)
        return 0

    if not args.spec:
        p.error("需要 --spec 或 --demo")

    if args.spec == "-":
        spec = json.load(sys.stdin)
    else:
        spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))

    # 支持一个文件里放多个图：{"charts": [ {...}, {...} ]}
    if "charts" in spec and isinstance(spec["charts"], list):
        last = None
        for sub in spec["charts"]:
            last = render(sub, outdir)
            print(last)
        return 0

    path = render(spec, outdir)
    print(path)  # 末行 = 生成文件的绝对路径
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
