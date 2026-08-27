#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""check_env.py —— 运行环境自检：依赖扫描 + 平台对应的安装指引。

industry-research-zh 技能装到一台新电脑/新 agent 时，先跑这个：

    python3 scripts/check_env.py            # 人类可读报告 + 安装指引
    python3 scripts/check_env.py --json     # 机器可读（agent 可据此决定下一步）

设计要点
--------
* 【纯标准库】零第三方依赖——正因为它要在"什么都还没装"的裸 Python 上运行。
* 区分三级：❌ 必需缺失（管线跑不起来）/ ⚠️ 建议补齐 / ✅ 就绪；
  对每个缺失项给出【当前平台对应的安装命令】（macOS brew / Ubuntu apt / pip / Docker）。
* 能区分"WeasyPrint 包没装"和"包装了但系统库(libpango等)缺失"两种不同病因。
* 退出码：0 = 必需项全就绪；1 = 有必需项缺失（agent/install.sh 可据此提示用户）。
* install.sh 安装后会自动调用本脚本；agent 首次使用技能时也应先跑一遍（见 SKILL.md）。
"""
from __future__ import annotations

import argparse
import ctypes.util
import importlib
import importlib.util
import json
import os
import platform
import shutil
import sys
from pathlib import Path

SKILL_ROOT = Path(__file__).resolve().parent.parent
FONT_DIR = SKILL_ROOT / "assets" / "fonts"
IS_MAC = sys.platform == "darwin"
IS_LINUX = sys.platform.startswith("linux")

# 各平台的修复命令（找不到包管理器时统一退到 Docker 路线）
FIX_SYSLIBS = (
    "brew install pango cairo gdk-pixbuf libffi" if IS_MAC
    else "sudo apt-get install -y libpango-1.0-0 libpangocairo-1.0-0 libpangoft2-1.0-0 "
         "libcairo2 libgdk-pixbuf-2.0-0 libffi-dev libharfbuzz0b libfribidi0 shared-mime-info" if IS_LINUX
    else "（请使用本技能的 Docker 路线：docker build -t industry-research-zh .）"
)
FIX_PIP = f"python3 -m pip install -r {SKILL_ROOT / 'requirements.txt'}"
FIX_SETUP = f"bash {SKILL_ROOT / 'setup.sh'}    # 一键：系统库 + 字体 + pip 依赖"
FIX_FONTS = f"bash {SKILL_ROOT / 'setup.sh'} --fonts-only"


class Doctor:
    def __init__(self):
        self.items = []          # {name, level(required|optional), ok, detail, fix}
        self.required_fail = 0

    def add(self, name, ok, detail, fix=None, required=True):
        self.items.append({"name": name, "required": required, "ok": bool(ok),
                           "detail": detail, "fix": fix if (fix and not ok) else None})
        if required and not ok:
            self.required_fail += 1

    # ── 各项检查 ────────────────────────────────────────────────
    def check_python(self):
        v = sys.version_info
        ok = (v.major, v.minor) >= (3, 9)
        self.add("Python ≥ 3.9", ok, f"当前 {platform.python_version()}（{sys.executable}）",
                 "请安装 Python 3.9+（建议 3.11+）：https://www.python.org/downloads/" if not ok else None)

    def check_pip(self):
        ok = importlib.util.find_spec("pip") is not None
        self.add("pip 可用", ok, "python3 -m pip 可用" if ok else "未检测到 pip 模块",
                 "python3 -m ensurepip --upgrade   # 或随系统包管理器安装 python3-pip")

    def check_package(self, module, pip_name, required=True, why=""):
        spec = importlib.util.find_spec(module)
        if spec is None:
            self.add(f"Python 包 · {pip_name}", False, f"未安装{('——' + why) if why else ''}",
                     f"python3 -m pip install {pip_name}    # 或整套安装：{FIX_PIP}",
                     required=required)
            return False
        try:
            mod = importlib.import_module(module)
            ver = getattr(mod, "__version__", "")
            self.add(f"Python 包 · {pip_name}", True,
                     f"已安装{(' v' + ver) if ver else ''}", required=required)
            return True
        except Exception as exc:  # 包在但导入失败（典型：weasyprint 缺系统库）
            self.add(f"Python 包 · {pip_name}", False,
                     f"已安装但导入失败：{type(exc).__name__}: {str(exc)[:140]}",
                     None, required=required)
            return False

    def check_weasyprint(self):
        """WeasyPrint 特殊处理：区分'包没装'与'系统库缺失'两种病因。"""
        if importlib.util.find_spec("weasyprint") is None:
            self.add("WeasyPrint（出 PDF）", False, "Python 包未安装",
                     f"{FIX_PIP}\n      若随后导入仍失败，再装系统库：{FIX_SYSLIBS}")
            return
        try:
            import weasyprint  # noqa: F401
            self.add("WeasyPrint（出 PDF）", True, f"可用 v{weasyprint.__version__}")
        except Exception as exc:
            missing = []
            for lib in ("gobject-2.0", "pango-1.0", "pangocairo-1.0", "cairo", "gdk_pixbuf-2.0"):
                if not ctypes.util.find_library(lib):
                    missing.append(lib)
            self.add("WeasyPrint（出 PDF）", False,
                     "包已安装，但加载失败——缺系统库"
                     + (f"（疑似缺：{', '.join(missing)}）" if missing else "")
                     + f"。原始错误：{str(exc)[:120]}",
                     f"{FIX_SYSLIBS}\n      或省心方案：{FIX_SETUP}")

    def check_fonts(self):
        fonts = []
        if FONT_DIR.is_dir():
            fonts = [p.name for p in FONT_DIR.iterdir()
                     if p.suffix.lower() in (".otf", ".ttf", ".ttc")]
        self.add("内置 CJK 字体（中文不乱码）", bool(fonts),
                 f"assets/fonts/ 含 {len(fonts)} 个字体：{', '.join(fonts[:3])}" if fonts
                 else "assets/fonts/ 为空——出图/出 PDF 中文会变方块",
                 FIX_FONTS)

    def check_docker(self):
        ok = shutil.which("docker") is not None
        self.add("Docker（可选的替代路线）", True,
                 "已安装——任何依赖问题都可改走容器路线" if ok
                 else "未安装（不影响本地路线；本地依赖装不齐时可考虑）",
                 required=False)

    def check_tavily_key(self):
        cfg = (Path(os.environ.get("XDG_CONFIG_HOME")
                    or Path.home() / ".config") / "industry-research-zh" / "tavily.key")
        has = bool(os.environ.get("TAVILY_API_KEY", "").strip()) or cfg.is_file()
        self.add("Tavily API key（可选数据源）", True,
                 "已配置" if has else "未配置（可选项；不配则用环境自带联网能力检索）",
                 required=False)

    def run(self):
        self.check_python()
        self.check_pip()
        self.check_weasyprint()
        self.check_package("markdown", "Markdown", why="Markdown→HTML 转换")
        self.check_package("pymdownx", "pymdown-extensions", why="排版增强扩展")
        self.check_package("matplotlib", "matplotlib", why="数据图表")
        self.check_package("PIL", "Pillow", why="图片输出")
        self.check_package("fontTools", "fonttools", why="字体族名识别")
        self.check_package("tavily", "tavily-python", required=False,
                           why="可选 Tavily 数据源（首次调用会自动安装）")
        self.check_fonts()
        self.check_docker()
        self.check_tavily_key()
        return self


def render(doc: Doctor) -> str:
    osname = f"{platform.system()} {platform.release()}" + (f" / {platform.machine()}" if platform.machine() else "")
    lines = ["=" * 64,
             "  industry-research-zh 环境自检 check_env",
             f"  平台：{osname}",
             "=" * 64]
    for it in doc.items:
        icon = "✅" if it["ok"] else ("❌" if it["required"] else "⚠️")
        lines.append(f"{icon} {it['name']}")
        lines.append(f"    {it['detail']}")
        if it["fix"]:
            lines.append(f"    ↳ 修复：{it['fix']}")
    lines.append("=" * 64)
    if doc.required_fail == 0:
        lines.append("结论：✅ 必需环境全部就绪，可直接使用本技能。")
    else:
        lines.append(f"结论：❌ 有 {doc.required_fail} 项必需环境缺失。两条修复路线任选：")
        lines.append(f"  A. 一键脚本（macOS/Ubuntu）：{FIX_SETUP}")
        lines.append(f"  B. Docker（跨平台最稳）：cd \"{SKILL_ROOT}\" && docker build -t industry-research-zh .")
        lines.append("  补齐后重跑本脚本确认全绿。")
    lines.append("=" * 64)
    return "\n".join(lines)


def main(argv=None):
    p = argparse.ArgumentParser(description="运行环境自检：依赖扫描 + 平台对应安装指引（纯标准库）")
    p.add_argument("--json", action="store_true", help="以 JSON 输出（agent 可据此决策）")
    args = p.parse_args(argv)

    doc = Doctor().run()
    if args.json:
        print(json.dumps({"platform": platform.platform(),
                          "python": platform.python_version(),
                          "skill_root": str(SKILL_ROOT),
                          "required_missing": doc.required_fail,
                          "items": doc.items}, ensure_ascii=False, indent=2))
    else:
        print(render(doc))
    return 0 if doc.required_fail == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
