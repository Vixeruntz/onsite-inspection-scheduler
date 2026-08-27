#!/usr/bin/env bash
# industry-research-zh —— 一键准备本地运行时（不用 Docker 的人用这个）
# 在 macOS 与 Ubuntu/Debian 上分别安装：WeasyPrint 系统库 + 中文字体 + pip 依赖。
# 与用哪个 agent 无关：三家 agent 都只是 shell 出去跑这些 Python 脚本。
#
# 用法：
#   bash setup.sh                # 完整安装（系统库 + 字体 + Python 依赖）
#   bash setup.sh --fonts-only   # 只补 assets/fonts/ 下的内置 CJK 字体
#   bash setup.sh --no-venv      # 不创建 venv，直接装进当前 Python 环境
set -euo pipefail

# 技能根目录 = 本脚本所在目录（不硬编码绝对路径）
SKILL_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FONT_DIR="$SKILL_ROOT/assets/fonts"
REQ="$SKILL_ROOT/requirements.txt"

FONTS_ONLY=0
USE_VENV=1
for arg in "$@"; do
  case "$arg" in
    --fonts-only) FONTS_ONLY=1 ;;
    --no-venv)    USE_VENV=0 ;;
    -h|--help) grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "未知参数：$arg（用 --help 查看）" >&2; exit 2 ;;
  esac
done

log(){ printf '\033[1;34m[setup]\033[0m %s\n' "$*"; }
warn(){ printf '\033[1;33m[setup] 警告：\033[0m %s\n' "$*" >&2; }

OS="$(uname -s)"

# ── 内置 CJK 字体：缺则从公开镜像下载 Noto Sans CJK SC（思源黑体同源）──
ensure_fonts(){
  mkdir -p "$FONT_DIR"
  if ls "$FONT_DIR"/*.otf "$FONT_DIR"/*.ttf "$FONT_DIR"/*.ttc >/dev/null 2>&1; then
    log "已存在内置字体：$(ls "$FONT_DIR" | tr '\n' ' ')"
    return 0
  fi
  log "assets/fonts/ 为空，正在从公开镜像下载 Noto Sans CJK SC（约 33MB）…"
  local base="https://github.com/notofonts/noto-cjk/raw/main/Sans/OTF/SimplifiedChinese"
  local ok=1
  for w in Regular Bold; do
    if ! curl -fL --retry 3 --connect-timeout 20 -o "$FONT_DIR/NotoSansCJKsc-$w.otf" \
         "$base/NotoSansCJKsc-$w.otf"; then
      ok=0; warn "下载 NotoSansCJKsc-$w.otf 失败。"
    fi
  done
  if [ "$ok" -ne 1 ]; then
    warn "字体下载未完全成功。可手动放入思源黑体/Noto Sans CJK 的 .otf 到：$FONT_DIR"
    warn "公开来源：https://github.com/notofonts/noto-cjk  或  https://github.com/adobe-fonts/source-han-sans/releases"
  else
    log "字体就绪：$(ls "$FONT_DIR" | tr '\n' ' ')"
  fi
}

install_system_macos(){
  if ! command -v brew >/dev/null 2>&1; then
    warn "未检测到 Homebrew。请先安装：https://brew.sh/ ，或改用 Docker 路线。"
    return 0
  fi
  log "用 Homebrew 安装 WeasyPrint 系统依赖（pango/cairo/gdk-pixbuf/libffi）…"
  brew install pango cairo gdk-pixbuf libffi || warn "部分 brew 包安装失败，请检查。"
}

install_system_linux(){
  local SUDO=""; [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"
  if command -v apt-get >/dev/null 2>&1; then
    log "用 apt 安装 WeasyPrint 系统依赖与中文字体…"
    $SUDO apt-get update
    $SUDO apt-get install -y --no-install-recommends \
      libpango-1.0-0 libpangocairo-1.0-0 libpangoft2-1.0-0 libcairo2 \
      libgdk-pixbuf-2.0-0 libffi-dev libharfbuzz0b libfribidi0 \
      shared-mime-info fonts-noto-cjk fontconfig curl ca-certificates \
      || warn "部分 apt 包安装失败（不同发行版包名可能不同），请按 references/pdf-guidelines.md 手动补齐。"
  else
    warn "未检测到 apt-get。请参照 references/pdf-guidelines.md 用你的包管理器安装 Pango/Cairo/GDK-PixBuf 等，或改用 Docker。"
  fi
}

install_python(){
  command -v python3 >/dev/null 2>&1 || { warn "未找到 python3。"; return 1; }
  local PY="python3"
  if [ "$USE_VENV" -eq 1 ] && [ -z "${VIRTUAL_ENV:-}" ]; then
    log "创建虚拟环境：$SKILL_ROOT/.venv"
    python3 -m venv "$SKILL_ROOT/.venv"
    PY="$SKILL_ROOT/.venv/bin/python"
  fi
  log "安装 Python 依赖（$REQ）…"
  "$PY" -m pip install --upgrade pip >/dev/null
  "$PY" -m pip install -r "$REQ"
  log "Python 依赖安装完成。"
  if [ "$PY" != "python3" ]; then
    echo
    log "完成。本技能的脚本请用该 venv 的 Python 运行，例如："
    echo "    $PY scripts/build_report.py report.md -o report.pdf"
    echo "（或先执行： source \"$SKILL_ROOT/.venv/bin/activate\"，之后直接用 python 即可）"
  fi
}

# ── 主流程 ──
ensure_fonts
if [ "$FONTS_ONLY" -eq 1 ]; then
  log "--fonts-only：仅处理字体，结束。"
  exit 0
fi

case "$OS" in
  Darwin) install_system_macos ;;
  Linux)  install_system_linux ;;
  *) warn "未识别的系统：$OS。请手动安装 WeasyPrint 系统依赖，或改用 Docker。" ;;
esac

install_python

# 冒烟自检
PYBIN="python3"; [ -x "$SKILL_ROOT/.venv/bin/python" ] && PYBIN="$SKILL_ROOT/.venv/bin/python"
log "运行冒烟自检…"
if "$PYBIN" "$SKILL_ROOT/scripts/make_chart.py" --demo --out /tmp/irzh_setup_smoke.png >/dev/null 2>&1; then
  log "✅ 出图链路正常。"
else
  warn "出图自检未通过，请检查 matplotlib 与字体。"
fi
if "$PYBIN" -c "import weasyprint" >/dev/null 2>&1; then
  log "✅ WeasyPrint 可导入。运行时准备完成。"
else
  warn "WeasyPrint 导入失败，多半是系统库缺失，请看 references/pdf-guidelines.md，或改用 Docker。"
fi
echo
log "完整环境体检报告："
"$PYBIN" "$SKILL_ROOT/scripts/check_env.py" || true
