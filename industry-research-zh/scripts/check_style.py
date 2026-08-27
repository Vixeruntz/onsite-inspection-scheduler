#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Designed by Hank Zhao
"""check_style.py — 第三道质检：文风关（重复 · AI 套话 · 咨询语气）。

针对模型成文的两大通病（啰嗦重复、AI 味浓）与交付标准（顶级咨询的
冷静、中立、专业语气），做确定性检测，输出**逐条带行号的机械修复指令**——
能力较弱的模型不需要“懂文风”，照单逐条执行即可。

    python scripts/check_style.py report.md
    python scripts/check_style.py report.md --strict-style    # 告警也视为硬性失败
    python scripts/check_style.py report.md --json
    python scripts/check_style.py report.md --whitelist terms.txt

检测维度与判级
--------------
A. 重复（客观指纹）
   A1 近重复句：句对 Jaccard ≥0.75（近乎照抄）→ ❌ 合并型修复：保留信息量大的一句
      （执行摘要与结论的呼应属金字塔写法，已豁免摘要章）
   A1' 疑似同义复述：Jaccard ≥0.50 且包含度 ≥0.60（换词重说，AI 啰嗦典型形态）
      → ⚠️ 逐对人工判断（--strict-style 转硬性）
   A2 高频长片段：≥12 字片段全篇出现 ≥3 次（标题/术语自动豁免）→ ❌
B. AI 套话（量化密度，默认告警，--strict-style 硬性）
   B1 套话密度 > 1.5 处/千字 → ❌；0.8–1.5 → ⚠️
   B2 单一空洞强调词 > 2 次（如“值得注意的是”×5 是典型 AI 指纹）→ ⚠️
   B3 “其一/其二”式排比超限、段首雷同 → ⚠️
C. 咨询语气（冷静·中立·专业，默认告警，--strict-style 硬性；emoji 恒为硬性）
   C1 情绪/夸张词（爆发式、井喷、碾压…）→ 降温换词：让数据制造冲击
   C2 营销/煽动词（风口、蓝海、黄金赛道…）
   C3 绝对化断言（必然、毫无疑问、百分之百…）→ 换校准词：预计/或将/大概率
   C4 口语化（咱们、说白了、啦/嘛/呗…）
   C5 感叹号/emoji/反问滥用（专业报告几乎不用感叹号）
   语气违规合计 ≥3 处 → ❌（即便非 strict）

退出码：0 通过 / 1 未通过。词库与修复手法详见 references/style-guide.md（与本脚本同步维护）。
解析逻辑复用 _report_common.py，与另两道校验判定一致。
"""
from __future__ import annotations

import argparse
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from _report_common import (
    RE_CJK, SUMMARY_KEYS, find_reference_section, parse_sections,
    strip_fenced, strip_frontmatter, title_has,
)

# ───────────────────────── 词库（与 style-guide.md 同步） ─────────────────────────
# (pattern, is_regex)；均按“出现即列出、按密度/计数判级”处理，不搞一刀切零容忍。
LEXICON = {
    "AI套话·开篇套话": [
        (r"随着[^，。]{2,18}的(?:不断|快速|迅猛|蓬勃)?(?:发展|推进|演进|进步|普及)", True),
        (r"在[^，。]{2,14}(?:背景|浪潮|大潮|时代)下", True),
        ("众所周知", False), ("不言而喻", False), ("毋庸置疑", False), ("毋庸讳言", False),
    ],
    "AI套话·空洞强调": [
        ("值得注意的是", False), ("值得一提的是", False), ("值得强调的是", False),
        ("值得关注的是", False), ("需要指出的是", False), ("需要注意的是", False),
        ("不难发现", False), ("不难看出", False), ("由此可见", False), ("显而易见", False),
        ("综上所述", False), ("总而言之", False), ("总的来说", False), ("一言以蔽之", False),
        ("不可否认", False), ("无可否认", False),
    ],
    "AI套话·万能空词": [
        ("深远影响", False), ("深远的影响", False), ("重要意义", False), ("重大意义", False),
        ("里程碑", False), ("新篇章", False), ("新纪元", False), ("新征程", False),
        ("蓬勃发展", False), ("日新月异", False), ("方兴未艾", False), ("如火如荼", False),
        ("不可或缺", False), ("举足轻重", False), ("浓墨重彩", False), ("画上圆满", False),
        ("赋能", False), ("抓手", False), ("顶层设计", False), ("底层逻辑", False),
        ("弯道超车", False), ("换道超车", False), ("华丽转身", False),
    ],
    "AI套话·展望空话": [
        ("未来可期", False), ("前景广阔", False), ("广阔前景", False), ("大有可为", False),
        ("潜力巨大", False), ("不可限量", False), ("值得期待", False), ("拭目以待", False),
        ("乘风破浪", False), ("扬帆起航", False), ("百花齐放", False),
    ],
    "语气·情绪夸张": [
        ("爆发式", False), ("井喷", False), ("狂飙", False), ("疯狂", False), ("火爆", False),
        ("震惊", False), ("惊人", False), ("恐怖", False), ("炸裂", False), ("燃爆", False),
        ("突飞猛进", False), ("翻天覆地", False), ("天翻地覆", False), ("史无前例", False),
        ("空前绝后", False), ("一骑绝尘", False), ("碾压", False), ("吊打", False),
        ("完爆", False), ("秒杀", False), ("重磅", False), ("王炸", False), ("血洗", False),
    ],
    "语气·营销煽动": [
        ("黄金赛道", False), ("蓝海", False), ("风口", False), ("爆款", False),
        ("必买", False), ("错过后悔", False), ("躺赢", False), ("暴利", False),
    ],
    "语气·绝对化断言": [
        (r"必然(?:会|将|是)", True), (r"一定(?:会|能|是)", True), (r"肯定(?:会|能|是)", True),
        ("毫无疑问", False), ("板上钉钉", False), ("百分之百", False), (r"绝对(?:会|能|是)", True),
        (r"注定(?:会|将)", True), ("无可争议", False),
    ],
    "语气·口语化": [
        ("咱们", False), ("大家都知道", False), ("说白了", False), ("说实话", False),
        ("老实说", False), ("讲真", False), ("没毛病", False), ("妥妥的", False),
        (r"[啦嘛呗哈哟](?:[，。！？])", True), ("超级", False),
    ],
}
EMPTY_EMPHASIS = "AI套话·空洞强调"          # B2 单词条限频的类别
PER_WORD_LIMIT = 2                           # 单一空洞强调词最多出现次数
DENSITY_WARN, DENSITY_FAIL = 0.8, 1.5        # AI 套话密度阈值（处/千字）
TONE_FAIL_TOTAL = 3                          # 语气违规合计达此数 → 硬性失败
ENUM_PAT = re.compile(r"其[一二三四五]，")     # 排比脚手架
RE_EMOJI = re.compile("[\U0001F000-\U0001FAFF✀-➿☀-⛿]")
RE_EXCLAIM = re.compile(r"[！!]")
RE_RHETORIC = re.compile(r"[吗呢][？?]")
# 数字与标点规范（专业排版细节）
RE_FW_DIGIT = re.compile(r"[０-９]")            # 全角数字
RE_FW_PERCENT = re.compile(r"％")               # 全角百分号
RE_THOUSANDS = re.compile(r"(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])")   # 带千分位的数
RE_PLAIN_BIG = re.compile(r"(?<![\d,.])\d{5,}(?![\d,.%])")            # ≥5 位无分隔大数

FIX_HINT = {
    "AI套话·开篇套话": "删除型：删掉套话直接进入事实（或改为 SCQA 三句入题）",
    "AI套话·空洞强调": "删除型：整词删去，句子照常成立（“值得注意的是，X”→“X”）",
    "AI套话·万能空词": "具体化：写出影响/意义具体是什么、多大、何时（用数据替换形容）",
    "AI套话·展望空话": "具体化：换成可跟踪的判断（指标、阈值、时间窗），否则删段",
    "语气·情绪夸张": "降温换词：让数据制造冲击（“爆发式增长”→“同比增长 55.3%，为近五年最高”）",
    "语气·营销煽动": "中性化：换行业通用表述（“风口”→“高景气阶段”），并补来源",
    "语气·绝对化断言": "校准化：换“预计/或将/大概率/在…前提下”，并给判断条件",
    "语气·口语化": "书面化：改为客观陈述句",
}


# ───────────────────────── 文本抽取 ─────────────────────────
def extract_prose(text: str):
    """返回 (prose_lines=[(行号, 原文)], dup_sentences=[(行号, 规整句)], headings=[标题])。

    仅分析正文散文：剔除表格/标题/图片/引用块/代码/参考来源章节；
    近重复句检测额外豁免执行摘要章（金字塔写法允许摘要复述结论）。
    """
    no_fm = strip_frontmatter(text)
    fm_offset = text[:len(text) - len(no_fm)].count("\n")
    sections = parse_sections(no_fm)
    ref_idx = find_reference_section(sections)

    # 计算各章在 no_fm 中的行号范围，标记 摘要/参考来源 区域
    lines = no_fm.splitlines()
    skip_summary_lines, skip_ref_lines = set(), set()
    pos = 0
    sec_bounds = []
    for m in re.finditer(r"^(#{1,6})\s+(.*?)\s*(?:\{[^}]*\})?\s*$", no_fm, re.M):
        sec_bounds.append((no_fm[:m.start()].count("\n"), m.group(2).strip()))
    sec_bounds.append((len(lines), ""))
    for i in range(len(sec_bounds) - 1):
        start, title = sec_bounds[i]
        end = sec_bounds[i + 1][0]
        if title_has(title, SUMMARY_KEYS):
            skip_summary_lines.update(range(start, end))
        if ref_idx is not None and title_has(title, ("参考来源", "参考文献", "参考资料", "references")):
            skip_ref_lines.update(range(start, end))

    prose, dup_pool, headings = [], [], [t for _, t in sec_bounds if t]
    in_fence = False
    for i, ln in enumerate(lines):
        s = ln.strip()
        if s.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence or not s or i in skip_ref_lines:
            continue
        if s.startswith("#") or s.startswith("|") or s.startswith("![") or s.startswith("<!--"):
            continue
        if s.startswith(">"):           # 引用块（数据口径注等模板性内容）不参与文风检测
            continue
        s = re.sub(r"^[-*]\s+|^\d+[.)、]\s+", "", s)      # 列表标记
        lineno = i + fm_offset + 1
        prose.append((lineno, s))
        if i not in skip_summary_lines:
            for sent in re.split(r"(?<=[。！？!?])", s):
                norm = normalize_sentence(sent)
                if len(norm) >= 20:
                    dup_pool.append((lineno, sent.strip(), norm))
    return prose, dup_pool, headings


def normalize_sentence(sent: str) -> str:
    s = re.sub(r"\[[0-9,，、\-–~\s]+\]", "", sent)         # 去引用编号
    return re.sub(r"[^一-鿿A-Za-z0-9]", "", s)


def bigrams(s: str):
    return {s[i:i + 2] for i in range(len(s) - 1)}


# ───────────────────────── 各检测器 ─────────────────────────
def detect_near_dup(dup_pool, hard_jac=0.75, soft_jac=0.50, soft_cont=0.60):
    """双档检测。硬档：Jaccard ≥0.75（近乎照抄）。
    软档（疑似同义复述）：Jaccard ≥0.50 **且** 包含度 ≥0.60 —— 同义复述
    （换几个词把同一句话重说一遍）是 AI 啰嗦的典型形态，其指纹是两指标同时中高；
    单用包含度会误伤“短句与长句共享常用词”的正常句对（实测合法句对 Jaccard ≤0.32）。
    """
    hard, soft = [], []
    sigs = [(ln, raw, norm, bigrams(norm)) for ln, raw, norm in dup_pool]
    for i in range(len(sigs)):
        for j in range(i + 1, len(sigs)):
            a, b = sigs[i], sigs[j]
            if a[0] == b[0]:
                continue
            inter = len(a[3] & b[3])
            if not inter:
                continue
            jac = inter / len(a[3] | b[3])
            cont = inter / min(len(a[3]), len(b[3]))
            if jac >= soft_jac and cont >= soft_cont:
                rec = {"lines": [a[0], b[0]], "similarity": round(jac, 2),
                       "containment": round(cont, 2), "a": a[1][:48], "b": b[1][:48]}
                (hard if jac >= hard_jac else soft).append(rec)
    return hard, soft


def detect_shingles(prose, headings, whitelist, min_len=12, min_count=3, min_cjk=8):
    """检测重复的中文长片段。min_cjk：片段须含 ≥8 个汉字才计入——
    英文产品名/术语（Stack Overflow、GitHub Copilot 等）在中英混排报告里
    天然反复出现，属于术语而非啰嗦，不应误伤。"""
    text = "".join(normalize_sentence(s) for _, s in prose)
    counts = Counter()
    for i in range(len(text) - min_len + 1):
        k = text[i:i + min_len]
        if len(RE_CJK.findall(k)) >= min_cjk:
            counts[k] += 1
    head_blob = "".join(normalize_sentence(h) for h in headings)
    cand = {k: v for k, v in counts.items()
            if v >= min_count and k not in head_blob
            and not any(k in w or w in k for w in whitelist)}
    # 合并互为子串/邻接的片段，保留计数代表
    merged = []
    for k in sorted(cand, key=lambda x: -cand[x]):
        if not any(k in m or m in k or k[:-1] in m for m, _ in merged):
            merged.append((k, cand[k]))
    return [{"fragment": k, "count": v} for k, v in merged[:10]]


def scan_lexicon(prose):
    hits = defaultdict(list)   # 类别 → [(行号, 命中词, 句片段)]
    for ln, s in prose:
        for cat, entries in LEXICON.items():
            for pat, is_re in entries:
                if is_re:
                    for m in re.finditer(pat, s):
                        hits[cat].append((ln, m.group(0), s[:40]))
                else:
                    start = 0
                    while True:
                        k = s.find(pat, start)
                        if k < 0:
                            break
                        hits[cat].append((ln, pat, s[:40]))
                        start = k + len(pat)
    return hits


def scan_tone_symbols(prose):
    exclaim, emoji, rhetoric = [], [], []
    for ln, s in prose:
        if RE_EXCLAIM.search(s):
            exclaim.append((ln, s[:40]))
        if RE_EMOJI.search(s):
            emoji.append((ln, s[:40]))
        rhetoric += [(ln, s[:40])] * len(RE_RHETORIC.findall(s))
    return exclaim, emoji, rhetoric


def scan_number_style(prose):
    """数字与标点规范：全角数字、全角百分号、千分位风格混用。

    这些是中文专业报告最常见的“不专业”细节：全角数字（１２３）与全角％多来自
    输入法误切换；同一篇里 12,000 与 12000 两种写法并存则是多轮生成的拼接痕迹。
    """
    fw_digits, fw_percent = [], []
    has_sep, has_plain = [], []
    for ln, s in prose:
        if RE_FW_DIGIT.search(s):
            fw_digits.append((ln, s[:36]))
        if RE_FW_PERCENT.search(s):
            fw_percent.append((ln, s[:36]))
        if RE_THOUSANDS.search(s):
            has_sep.append(ln)
        if RE_PLAIN_BIG.search(s):
            has_plain.append(ln)
    mixed_sep = bool(has_sep) and bool(has_plain)
    return fw_digits, fw_percent, (has_sep[:3], has_plain[:3]) if mixed_sep else None


def detect_para_openers(prose, prefix_len=6, min_count=3):
    counts = Counter()
    for _, s in prose:
        if len(s) >= prefix_len + 10:
            counts[s[:prefix_len]] += 1
    return [{"opener": k, "count": v} for k, v in counts.items() if v >= min_count]


# ───────────────────────── 主流程 ─────────────────────────
def check(text: str, strict: bool, whitelist):
    report = {"checks": [], "passed": True, "warnings": [], "hits": {}}

    def add(name, ok, detail, hard=True):
        report["checks"].append({"name": name, "ok": bool(ok), "detail": detail, "hard": hard})
        if hard and not ok:
            report["passed"] = False

    prose, dup_pool, headings = extract_prose(text)
    cjk_total = sum(len(RE_CJK.findall(s)) for _, s in prose)
    kilo = max(cjk_total, 1) / 1000

    # A1 近重复句（双档：≥0.75 硬性；0.60–0.75 疑似同义复述，告警）
    dups, paraphrase = detect_near_dup(dup_pool)
    report["hits"]["near_duplicates"] = dups
    report["hits"]["paraphrase_suspects"] = paraphrase
    def _fmt(pairs):
        return "\n    ".join(
            f"- 第{h['lines'][0]}行 ↔ 第{h['lines'][1]}行（相似度{h['similarity']}）：“{h['a']}…” ↔ “{h['b']}…”"
            for h in pairs[:6])
    detail = "未发现跨段近重复句（≥0.75 硬性；执行摘要呼应已豁免）。" if not dups else \
        f"发现 {len(dups)} 对近重复句 → 合并型修复（保留信息量大的一句）：\n    {_fmt(dups)}"
    add("重复 · 近重复句", not dups, detail)
    add("重复 · 疑似同义复述", not paraphrase,
        "未发现疑似同义复述句对（Jaccard≥0.5 且包含度≥0.6）。" if not paraphrase else
        f"{len(paraphrase)} 对句子疑似同一观点换词重说 → 逐对人工判断，确属复述则合并：\n    {_fmt(paraphrase)}",
        hard=strict)
    if paraphrase and not strict:
        report["warnings"].append("存在疑似同义复述句对（详见检查项），AI 啰嗦的典型形态，建议合并。")

    # A2 高频长片段
    sh = detect_shingles(prose, headings, whitelist)
    report["hits"]["repeated_fragments"] = sh
    add("重复 · 高频长片段", not sh,
        "无 ≥12 字片段重复 3 次以上（标题与白名单术语已豁免）。" if not sh else
        f"以下长片段重复出现 → 换表述或删冗余：\n    " + "\n    ".join(
            f"- “{x['fragment']}” ×{x['count']}" for x in sh[:6]))

    # B AI 套话
    lex = scan_lexicon(prose)
    cliche_hits = [(c, h) for c in LEXICON if c.startswith("AI套话") for h in lex.get(c, [])]
    density = len(cliche_hits) / kilo
    report["hits"]["cliche"] = {c: lex.get(c, []) for c in LEXICON if c.startswith("AI套话")}
    sample_lines = "\n    ".join(
        f"- 第{ln}行〔{cat.split('·')[1]}〕“{w}” → {FIX_HINT[cat]}"
        for cat, (ln, w, _s) in [(c, h) for c, h in cliche_hits][:8])
    if density > DENSITY_FAIL:
        add("AI味 · 套话密度", False,
            f"密度 {density:.2f} 处/千字（>{DENSITY_FAIL} 硬性上限，共 {len(cliche_hits)} 处）：\n    {sample_lines}")
    elif density > DENSITY_WARN:
        add("AI味 · 套话密度", False,
            f"密度 {density:.2f} 处/千字（建议 ≤{DENSITY_WARN}，共 {len(cliche_hits)} 处）：\n    {sample_lines}",
            hard=strict)
        if not strict:
            report["warnings"].append("套话密度偏高，建议按上方清单逐条删改。")
    else:
        add("AI味 · 套话密度", True,
            f"密度 {density:.2f} 处/千字（≤{DENSITY_WARN}，共 {len(cliche_hits)} 处，正文 {cjk_total} 字）。"
            + (f"\n    {sample_lines}" if cliche_hits else ""))

    # B2 单词条限频
    word_counts = Counter(w for ln, w, _ in lex.get(EMPTY_EMPHASIS, []))
    over = [(w, c) for w, c in word_counts.items() if c > PER_WORD_LIMIT]
    add("AI味 · 单词条限频", not over,
        f"空洞强调词均 ≤{PER_WORD_LIMIT} 次。" if not over else
        "以下口头禅超限（典型 AI 指纹）→ 保留 1 处其余删除：" + "；".join(f"“{w}”×{c}" for w, c in over),
        hard=strict or any(c >= PER_WORD_LIMIT * 2 for _, c in over))

    # B3 结构模板化
    enum_n = sum(len(ENUM_PAT.findall(s)) for _, s in prose)
    openers = detect_para_openers(prose)
    tmpl_issues = []
    if enum_n > 6:
        tmpl_issues.append(f"“其一/其二”式排比共 {enum_n} 处（>6），建议改用自然行文")
    for o in openers:
        tmpl_issues.append(f"{o['count']} 个段落以“{o['opener']}”开头，改写其中部分段首")
    add("AI味 · 结构模板化", not tmpl_issues,
        "排比与段首多样性正常。" if not tmpl_issues else "；".join(tmpl_issues), hard=False)
    if tmpl_issues and not strict:
        report["warnings"].append("结构模板化属告警项：按提示改写即可。")

    # B4 数字与标点规范
    fw_digits, fw_percent, mixed_sep = scan_number_style(prose)
    num_issues = []
    if fw_digits:
        num_issues.append("全角数字 → 改半角：" + "；".join(f"第{ln}行“{s}…”" for ln, s in fw_digits[:4]))
    if fw_percent:
        num_issues.append("全角％ → 改半角 %：" + "；".join(f"第{ln}行" for ln, _ in fw_percent[:4]))
    if mixed_sep:
        num_issues.append(f"千分位风格混用（如第{mixed_sep[0][0]}行带分隔符、第{mixed_sep[1][0]}行不带）→ 全篇统一一种写法")
    report["hits"]["number_style"] = {"fullwidth_digits": fw_digits, "fullwidth_percent": fw_percent,
                                      "mixed_thousands": bool(mixed_sep)}
    add("规范 · 数字与标点", not num_issues,
        "无全角数字/％，千分位风格统一。" if not num_issues else "\n    ".join(num_issues),
        hard=strict)
    if num_issues and not strict:
        report["warnings"].append("数字/标点规范问题（详见检查项），机械替换即可清零。")

    # C 语气
    tone_cats = [c for c in LEXICON if c.startswith("语气")]
    tone_hits = [(c, h) for c in tone_cats for h in lex.get(c, [])]
    exclaim, emoji, rhetoric = scan_tone_symbols(prose)
    report["hits"]["tone"] = {c: lex.get(c, []) for c in tone_cats}
    report["hits"]["exclaim"], report["hits"]["emoji"] = exclaim, emoji

    add("语气 · emoji/颜文字", not emoji,
        "无 emoji。" if not emoji else "专业报告禁用 emoji → 删除：" + "；".join(f"第{ln}行" for ln, _ in emoji))

    tone_total = len(tone_hits) + len(exclaim) + max(0, len(rhetoric) - 3)
    tone_detail_lines = [f"- 第{ln}行〔{cat.split('·')[1]}〕“{w}” → {FIX_HINT[cat]}"
                         for cat, (ln, w, _s) in tone_hits[:8]]
    tone_detail_lines += [f"- 第{ln}行 感叹号 → 改句号，让数据自己说话" for ln, _ in exclaim[:4]]
    if len(rhetoric) > 3:
        tone_detail_lines.append(f"- 反问/设问共 {len(rhetoric)} 处（>3），保留至多 2–3 处")
    detail = ("未发现情绪化、营销化、绝对化、口语化表达；无感叹号滥用——符合冷静中立专业基调。"
              if tone_total == 0 else
              f"语气违规 {tone_total} 处（≥{TONE_FAIL_TOTAL} 为硬性失败）：\n    " + "\n    ".join(tone_detail_lines))
    add("语气 · 冷静中立专业", tone_total == 0, detail,
        hard=strict or tone_total >= TONE_FAIL_TOTAL)
    if 0 < tone_total < TONE_FAIL_TOTAL and not strict:
        report["warnings"].append("存在少量语气违规（详见检查项），建议清零后交付。")

    return report


def render_text(report) -> str:
    lines = ["=" * 62, "  文风质检 check_style（重复 · AI 套话 · 咨询语气）", "=" * 62]
    for c in report["checks"]:
        icon = "✅" if c["ok"] else ("❌" if c["hard"] else "⚠️")
        lines.append(f"{icon} {c['name']}")
        for dl in str(c["detail"]).split("\n"):
            lines.append(f"    {dl}")
    if report["warnings"]:
        lines.append("-" * 62)
        for w in report["warnings"]:
            lines.append(f"  ⚠️  {w}")
    lines.append("=" * 62)
    lines.append("结果：" + ("✅ 通过（PASS）" if report["passed"]
                            else "❌ 未通过（FAIL）——按各项“修复”指引逐条改完后重跑"))
    lines.append("=" * 62)
    return "\n".join(lines)


def main(argv=None):
    p = argparse.ArgumentParser(description="文风质检：重复 / AI 套话 / 顶级咨询语气（冷静·中立·专业）")
    p.add_argument("input", help="待检的 Markdown 报告")
    p.add_argument("--strict-style", action="store_true", help="所有告警升级为硬性失败")
    p.add_argument("--whitelist", help="术语白名单文件（每行一个，长片段检测豁免）")
    p.add_argument("--json", action="store_true", help="以 JSON 输出")
    args = p.parse_args(argv)

    whitelist = []
    if args.whitelist:
        whitelist = [w.strip() for w in Path(args.whitelist).read_text(encoding="utf-8").splitlines()
                     if w.strip() and not w.startswith("#")]

    text = Path(args.input).read_text(encoding="utf-8")
    report = check(text, args.strict_style, whitelist)

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2, default=str))
    else:
        print(render_text(report))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
