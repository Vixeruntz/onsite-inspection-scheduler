#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""tavily_search.py —— 可选数据源：用 Tavily 做结构化联网检索 / 正文抽取。

industry-research-zh 技能的【可选】数据源。配置了 API key 就能用 Tavily 这个
面向 AI 的检索 API 获取干净的英文资料；**没配置也不影响技能正常工作**——
此时请改用你当前环境中可用的联网检索/浏览能力（见 SKILL.md 与 references/data-sources.md）。

用法（由 agent 命令行调用，与具体 agent 无关）：
    python scripts/tavily_search.py check
    python scripts/tavily_search.py search "China industrial robot market size 2024 IFR" --topic finance
    python scripts/tavily_search.py search "<query>" --max-results 8 --as-sources
    python scripts/tavily_search.py extract https://example.com/report --format markdown

API key 配置（优先级从高到低）：
    1) --api-key <KEY>           （不推荐：进程列表可见，仅供临时调试）
    2) 环境变量 TAVILY_API_KEY    （推荐）
    3) --api-key-file <PATH>     （指定密钥文件）
    4) ~/.config/industry-research-zh/tavily.key   （默认密钥文件，位于技能目录之外，
                                                    不会被打包/安装/软链带走）

退出码：0 成功 / 2 用法或参数错误 / 3 未配置 key（可选数据源，可改用其他联网能力）
        / 4 网络或超时 / 5 鉴权失败(无效 key) / 6 用量超限 / 1 其他错误。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

DEFAULT_CONFIG_REL = "industry-research-zh/tavily.key"  # 位于 $XDG_CONFIG_HOME 或 ~/.config 之下


# ---------------------------------------------------------------------------
# API key 解析（绝不硬编码、绝不回显完整 key）
# ---------------------------------------------------------------------------
def default_config_path() -> Path:
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    return Path(base) / DEFAULT_CONFIG_REL


def _read_key_file(path: Path):
    """从密钥文件读取 key：支持整行就是 key，或 `TAVILY_API_KEY=xxx` 形式。"""
    try:
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            if "=" in line:
                line = line.split("=", 1)[1].strip()
            line = line.strip().strip('"').strip("'")
            if line:
                return line
    except OSError:
        return None
    return None


def resolve_api_key(args):
    """返回 (key, source_desc)；找不到返回 (None, None)。"""
    if getattr(args, "api_key", None):
        print("[tavily] 警告：--api-key 会出现在进程列表中，存在泄露风险；"
              "建议改用环境变量 TAVILY_API_KEY 或 --api-key-file。", file=sys.stderr)
        return args.api_key.strip(), "命令行 --api-key"
    env = os.environ.get("TAVILY_API_KEY")
    if env and env.strip():
        return env.strip(), "环境变量 TAVILY_API_KEY"
    if getattr(args, "api_key_file", None):
        k = _read_key_file(Path(args.api_key_file).expanduser())
        if k:
            return k, f"--api-key-file（{args.api_key_file}）"
        print(f"[tavily] 警告：--api-key-file 指定的文件中未读到有效 key：{args.api_key_file}",
              file=sys.stderr)
    cfg = Path(args.config_file).expanduser() if getattr(args, "config_file", None) else default_config_path()
    k = _read_key_file(cfg)
    if k:
        return k, f"密钥文件（{cfg}）"
    return None, None


def mask_key(key: str) -> str:
    """掩码显示，避免泄露：仅保留前缀与末 4 位。"""
    if not key:
        return "（空）"
    if len(key) <= 10:
        return "••••"
    prefix = key[:5] if key.startswith("tvly-") else key[:2]
    return f"{prefix}••••{key[-4:]}（长度 {len(key)}）"


def not_configured_message():
    print(
        "[tavily] 未检测到 Tavily API key —— 这是【可选】数据源，技能不依赖它即可工作。\n"
        "         如需启用，请任选其一配置：\n"
        "           export TAVILY_API_KEY=tvly-你的key            （推荐）\n"
        "           或  --api-key-file /路径/tavily.key\n"
        f"           或  写入默认文件：{default_config_path()}\n"
        "         未配置时：请改用你当前环境中可用的联网检索/浏览能力获取英文资料。",
        file=sys.stderr,
    )


# ---------------------------------------------------------------------------
# 客户端与错误映射
# ---------------------------------------------------------------------------
def _import_tavily_client():
    from tavily import TavilyClient
    return TavilyClient


def make_client(api_key: str):
    """返回 TavilyClient；若 tavily-python 未安装，则在运行时自动安装一次再用。

    自动安装可用环境变量 IRZH_NO_AUTO_INSTALL=1 关闭（改为只提示手动安装）。
    安装进当前解释器（sys.executable），不污染其他环境。
    """
    try:
        return _import_tavily_client()(api_key=api_key, client_name="industry-research-zh")
    except ImportError:
        pass
    no_auto = os.environ.get("IRZH_NO_AUTO_INSTALL", "").lower() in ("1", "true", "yes")
    if no_auto:
        print(
            "[tavily] 未安装 tavily-python（可选数据源依赖）。请先安装：\n"
            "           pip install tavily-python\n"
            "         或运行技能根目录的 setup.sh / 使用 Dockerfile（已包含该依赖）。",
            file=sys.stderr,
        )
        raise SystemExit(3)
    print("[tavily] 未检测到 tavily-python，正在尝试自动安装：pip install tavily-python …", file=sys.stderr)
    import subprocess
    try:
        subprocess.run([sys.executable, "-m", "pip", "install", "tavily-python"],
                       check=True)
    except Exception as e:
        print(
            f"[tavily] 自动安装失败（{e}）。请手动安装：\n"
            "           pip install tavily-python\n"
            "         若是 Homebrew/系统 Python 报 externally-managed，建议先建虚拟环境"
            "（或运行技能根目录的 setup.sh）。",
            file=sys.stderr,
        )
        raise SystemExit(3)
    try:
        return _import_tavily_client()(api_key=api_key, client_name="industry-research-zh")
    except Exception as e:
        print(f"[tavily] 安装后仍无法导入 tavily-python：{e}", file=sys.stderr)
        raise SystemExit(3)


def run_with_error_mapping(fn):
    """执行 fn()，把各类异常映射成清晰中文提示与退出码；不泄露 key。"""
    try:
        from tavily.errors import (
            InvalidAPIKeyError, MissingAPIKeyError, UsageLimitExceededError,
            ForbiddenError, BadRequestError,
        )
    except Exception:  # 理论上 make_client 已校验
        InvalidAPIKeyError = MissingAPIKeyError = UsageLimitExceededError = ()
        ForbiddenError = BadRequestError = ()
    try:
        return fn()
    except (InvalidAPIKeyError, ForbiddenError) as e:
        print(f"[tavily] 鉴权失败：API key 无效或无权限。请检查 key 是否正确、是否过期。（{e}）", file=sys.stderr)
        raise SystemExit(5)
    except MissingAPIKeyError:
        not_configured_message()
        raise SystemExit(3)
    except UsageLimitExceededError as e:
        print(f"[tavily] 用量超限：Tavily 额度已用尽或受限。（{e}）", file=sys.stderr)
        raise SystemExit(6)
    except BadRequestError as e:
        print(f"[tavily] 请求参数有误：{e}", file=sys.stderr)
        raise SystemExit(2)
    except Exception as e:  # 网络/超时/其他
        name = type(e).__name__
        if any(t in name for t in ("Timeout", "Connection", "URLError", "SSL", "Proxy", "Network")):
            print(f"[tavily] 网络错误或超时：{name}: {e}", file=sys.stderr)
            raise SystemExit(4)
        print(f"[tavily] 调用失败：{name}: {e}", file=sys.stderr)
        raise SystemExit(1)


def _split_domains(val):
    if not val:
        return None
    items = [d.strip() for d in val.replace("，", ",").split(",") if d.strip()]
    return items or None


# ---------------------------------------------------------------------------
# 输出格式化
# ---------------------------------------------------------------------------
def print_search_human(resp: dict):
    q = resp.get("query", "")
    results = resp.get("results", []) or []
    print(f"🔎 查询：{q}    （命中 {len(results)} 条，用时 {resp.get('response_time','?')}s）")
    if resp.get("answer"):
        print("\n— Tavily 综合回答（仅供参考，撰写时仍须自行核验并标注来源）—")
        print(f"  {resp['answer']}")
    print()
    for i, r in enumerate(results, 1):
        date = r.get("published_date")
        head = f"[{i}] {r.get('title','(无标题)')}"
        print(head)
        print(f"     {r.get('url','')}" + (f"   ({date})" if date else "")
              + (f"   score={r.get('score'):.3f}" if isinstance(r.get('score'), (int, float)) else ""))
        content = (r.get("content") or "").strip()
        if content:
            print(f"     {content}")
        if r.get("raw_content"):
            rc = r["raw_content"].strip().replace("\n", " ")
            print(f"     [正文摘录] {rc[:300]}{'…' if len(rc) > 300 else ''}")
        print()


def print_search_as_sources(resp: dict):
    """格式化为“参考来源”条目，可直接粘进报告并被 verify_citations.py 解析。"""
    results = resp.get("results", []) or []
    print("# 参考来源（Tavily 检索结果，请人工核验后保留）{.references}\n")
    for i, r in enumerate(results, 1):
        title = (r.get("title") or "").strip() or "(无标题)"
        date = r.get("published_date")
        suffix = f"（{date}）" if date else ""
        print(f"{i}. {title}{suffix}. {r.get('url','')}")


def print_extract_human(resp: dict):
    results = resp.get("results", []) or []
    failed = resp.get("failed_results", []) or []
    print(f"📄 抽取成功 {len(results)} 条，失败 {len(failed)} 条，用时 {resp.get('response_time','?')}s\n")
    for r in results:
        print(f"===== {r.get('url','')} =====")
        body = (r.get("raw_content") or r.get("content") or "").strip()
        print(body if body else "(无正文)")
        print()
    for f in failed:
        print(f"[失败] {f.get('url','')} —— {f.get('error','')}", file=sys.stderr)


# ---------------------------------------------------------------------------
# 子命令
# ---------------------------------------------------------------------------
def cmd_check(args):
    key, source = resolve_api_key(args)
    if not key:
        not_configured_message()
        return 3
    print(f"[tavily] ✅ 已检测到 API key")
    print(f"         来源：{source}")
    print(f"         掩码：{mask_key(key)}")
    try:
        import importlib.metadata as m
        print(f"         tavily-python：{m.version('tavily-python')}")
    except Exception:
        print("         tavily-python：未安装（请 pip install tavily-python）")
    print("         说明：check 不发起网络请求；要做一次真实联通测试，运行："
          "\n           python scripts/tavily_search.py search \"test\" --max-results 1")
    return 0


def cmd_search(args):
    key, _ = resolve_api_key(args)
    if not key:
        not_configured_message()
        return 3
    client = make_client(key)
    kwargs = dict(
        query=args.query,
        max_results=max(0, min(20, args.max_results)),
        search_depth=args.search_depth,
        topic=args.topic,
        time_range=args.time_range,
        include_domains=_split_domains(args.include_domains),
        exclude_domains=_split_domains(args.exclude_domains),
        include_answer=args.include_answer,
        include_raw_content=("markdown" if args.include_raw_content else None),
        timeout=args.timeout,
    )
    if args.days is not None:
        kwargs["days"] = args.days
    if args.country:
        kwargs["country"] = args.country
    kwargs = {k: v for k, v in kwargs.items() if v is not None}
    resp = run_with_error_mapping(lambda: client.search(**kwargs))
    if args.json:
        print(json.dumps(resp, ensure_ascii=False, indent=2))
    elif args.as_sources:
        print_search_as_sources(resp)
    else:
        print_search_human(resp)
    return 0


def cmd_extract(args):
    key, _ = resolve_api_key(args)
    if not key:
        not_configured_message()
        return 3
    client = make_client(key)
    kwargs = dict(
        urls=args.urls,
        extract_depth=args.extract_depth,
        format=args.format,
        timeout=args.timeout,
    )
    kwargs = {k: v for k, v in kwargs.items() if v is not None}
    resp = run_with_error_mapping(lambda: client.extract(**kwargs))
    if args.json:
        print(json.dumps(resp, ensure_ascii=False, indent=2))
    else:
        print_extract_human(resp)
    return 0


def build_parser():
    p = argparse.ArgumentParser(
        description="可选数据源：用 Tavily 做结构化联网检索 / 正文抽取（未配置 key 时技能照常工作）")
    # key 解析相关：放到公共父解析器，各子命令共享
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--api-key", help="直接传 key（不推荐，进程列表可见）")
    common.add_argument("--api-key-file", help="密钥文件路径")
    common.add_argument("--config-file", help="自定义默认密钥文件路径（覆盖 ~/.config 默认）")
    common.add_argument("--json", action="store_true", help="以 JSON 输出原始响应")
    common.add_argument("--timeout", type=float, default=60.0, help="单次调用超时秒数")

    sub = p.add_subparsers(dest="cmd", required=True)

    ps = sub.add_parser("search", parents=[common], help="检索")
    ps.add_argument("query", help="检索式（建议用英文，命中更优质一手资料）")
    ps.add_argument("--max-results", type=int, default=5, help="返回条数 0–20（默认 5）")
    ps.add_argument("--search-depth", choices=["basic", "advanced", "fast", "ultra-fast"],
                    help="检索深度（默认 basic）")
    ps.add_argument("--topic", choices=["general", "news", "finance"],
                    help="主题；finance 适合经济/金融指标，news 适合时效信息")
    ps.add_argument("--time-range", choices=["day", "week", "month", "year"], help="时间范围")
    ps.add_argument("--days", type=int, help="news 主题下的最近天数")
    ps.add_argument("--country", help="偏向某国结果（如 china、united states）")
    ps.add_argument("--include-domains", help="只在这些域名内检索（逗号分隔）")
    ps.add_argument("--exclude-domains", help="排除这些域名（逗号分隔）")
    ps.add_argument("--include-raw-content", action="store_true", help="附带页面正文摘录")
    ps.add_argument("--include-answer", action="store_true",
                    help="附带 Tavily 综合回答（默认关；开启也须自行核验与标注来源）")
    ps.add_argument("--as-sources", action="store_true",
                    help="把结果格式化为“参考来源”条目，便于落进引用台账")
    ps.set_defaults(func=cmd_search)

    pe = sub.add_parser("extract", parents=[common], help="按 URL 抽取干净正文")
    pe.add_argument("urls", nargs="+", help="一个或多个 URL")
    pe.add_argument("--extract-depth", choices=["basic", "advanced"], help="抽取深度")
    pe.add_argument("--format", choices=["markdown", "text"], help="正文格式（默认 markdown）")
    pe.set_defaults(func=cmd_extract)

    pc = sub.add_parser("check", parents=[common], help="检查 key 配置（不发网络请求）")
    pc.set_defaults(func=cmd_check)
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
