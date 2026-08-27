#!/usr/bin/env bash
# industry-research-zh —— 跨 Agent 安装器（一个脚本装进 Claude Code / Codex / Hermes）
#
# 默认（用户级）：自动探测本机装了哪些 agent，把本技能装进各自的 skills 目录：
#   Claude Code → ~/.claude/skills/      Codex → ~/.codex/skills/      Hermes → ~/.hermes/skills/
# 探测不到某个 agent 就【静默跳过】，不报错。
#
# 用法：
#   bash install.sh                 # 用户级安装到已检测到的 agent（复制）
#   bash install.sh --symlink       # 用软链接：改一处、三家同步
#   bash install.sh --all           # 三家都装（即使没检测到该 agent，也创建目录）
#   bash install.sh --project [DIR] # 项目级安装到 DIR（默认当前目录）的
#                                   #   .claude/skills/ .codex/skills/ .hermes/skills/ 与 项目根 skills/
#   bash install.sh --project --symlink
set -euo pipefail

SKILL_SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_NAME="$(basename "$SKILL_SRC")"

SYMLINK=0; FORCE_ALL=0; PROJECT=0; PROJECT_DIR=""; NO_CHECK=0
while [ $# -gt 0 ]; do
  case "$1" in
    --symlink)  SYMLINK=1 ;;
    --all)      FORCE_ALL=1 ;;
    --no-check) NO_CHECK=1 ;;
    --project)  PROJECT=1; if [ -n "${2:-}" ] && [ "${2#-}" = "$2" ]; then PROJECT_DIR="$2"; shift; fi ;;
    -h|--help) grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "未知参数：$1（用 --help 查看）" >&2; exit 2 ;;
  esac
  shift
done

log(){  printf '\033[1;34m[install]\033[0m %s\n' "$*"; }
ok(){   printf '\033[1;32m[install]\033[0m %s\n' "$*"; }
skip(){ printf '\033[2m[install] 跳过：%s\033[0m\n' "$*"; }

abspath(){ (cd "$1" 2>/dev/null && pwd) || printf '%s' "$1"; }

INSTALLED=0

# 把技能装进某个 skills 目录（复制或软链接）
install_into(){
  local skills_dir="$1"
  local dest="$skills_dir/$SKILL_NAME"

  # 避免把技能装到它自己头上
  if [ -e "$dest" ] && [ "$(abspath "$dest")" = "$SKILL_SRC" ]; then
    skip "$dest 即源目录本身，无需安装"; return 0
  fi

  mkdir -p "$skills_dir"

  if [ "$SYMLINK" -eq 1 ]; then
    if [ -e "$dest" ] || [ -L "$dest" ]; then rm -rf "$dest"; fi
    ln -s "$SKILL_SRC" "$dest"
    ok "软链接：$dest → $SKILL_SRC"
  else
    rm -rf "$dest"
    if command -v rsync >/dev/null 2>&1; then
      rsync -a \
        --exclude '.venv' --exclude '.git' --exclude '__pycache__' \
        --exclude '*.pyc' --exclude '.DS_Store' \
        "$SKILL_SRC/" "$dest/"
    else
      mkdir -p "$dest"
      cp -R "$SKILL_SRC/." "$dest/"
      rm -rf "$dest/.venv" "$dest/.git" "$dest/__pycache__" 2>/dev/null || true
    fi
    ok "已复制：$dest"
  fi
  INSTALLED=$((INSTALLED+1))
}

if [ "$PROJECT" -eq 1 ]; then
  # ── 项目级 ──
  local_root="${PROJECT_DIR:-$PWD}"
  local_root="$(abspath "$local_root")"
  log "项目级安装到：$local_root"
  install_into "$local_root/.claude/skills"
  install_into "$local_root/.codex/skills"
  install_into "$local_root/.hermes/skills"
  install_into "$local_root/skills"
else
  # ── 用户级：探测各 agent 的 home 目录 ──
  log "用户级安装（源：$SKILL_SRC）"
  # agent:home 列表
  for pair in "Claude Code:$HOME/.claude" "Codex:$HOME/.codex" "Hermes:$HOME/.hermes"; do
    name="${pair%%:*}"; home="${pair##*:}"
    if [ -d "$home" ] || [ "$FORCE_ALL" -eq 1 ]; then
      log "检测到 $name（$home）"
      install_into "$home/skills"
    else
      skip "$name 未安装（无 $home）；用 --all 可强制安装"
    fi
  done
fi

echo
if [ "$INSTALLED" -gt 0 ]; then
  ok "完成：共安装到 $INSTALLED 处。"
  cat <<EOF

后续：
  • Claude Code：放进 skills 目录即自动发现，直接在会话里用即可。
  • Codex：需在配置中启用 skills（实验特性），并【开新会话】后生效。
  • Hermes：放进 ~/.hermes/skills/ 会自动发现。
EOF

  # ── 装完立刻做依赖环境扫描，缺什么、怎么补，当场给指引（--no-check 跳过）──
  if [ "$NO_CHECK" -eq 0 ]; then
    echo
    log "正在扫描运行环境（依赖 / 系统库 / 字体）……"
    if command -v python3 >/dev/null 2>&1; then
      python3 "$SKILL_SRC/scripts/check_env.py" || \
        log "提示：按上方“修复”指引补齐后，重跑 scripts/check_env.py 确认全绿即可使用。"
    else
      printf '\033[1;33m[install] 警告：\033[0m 未找到 python3——请先安装 Python 3.9+，'
      printf '然后运行 scripts/check_env.py 获取完整环境指引。\n'
    fi
  fi
else
  log "没有安装到任何位置。可用 --all 强制安装到三家用户目录，或用 --project 安装到当前项目。"
fi
