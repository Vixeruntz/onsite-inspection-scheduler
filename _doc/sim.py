# -*- coding: utf-8 -*-
"""整周制粗排样例：项目视图（项目×每次检查 合并明细）+ 产能分析"""
from openpyxl import load_workbook, Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from datetime import date, datetime, timedelta
from collections import defaultdict, Counter

SRC = "1、2026（资产部）授信检查计划（样表）.xlsx"
OUT = "产品架构设计_样例排期表.xlsx"

# ---------- 1. 读样表 ----------
wb = load_workbook(SRC, data_only=True)
ws = wb["Sheet0"]
rows = list(ws.iter_rows(values_only=True))
H = {name: i for i, name in enumerate(rows[0])}

def pdate(v):
    if v is None: return None
    if isinstance(v, datetime): return v.date()
    if isinstance(v, date): return v
    if isinstance(v, str):
        for f in ("%Y-%m-%d", "%Y/%m/%d"):
            try: return datetime.strptime(v.strip(), f).date()
            except: pass
    return None

def pint(v):
    try: return int(v)
    except: return 0

def short_ct(c):
    c = str(c or "")
    if c.startswith("内部"): return "内部"
    if "协同项目A" in c: return "协同A"
    if "协同项目B" in c: return "协同B"
    if c.startswith("外部"): return "外部"
    return c[:6]

projects = []
for r in rows[1:]:
    if not r[H["商业伙伴名称"]]: continue
    on, off = pint(r[H["现场检查次数"]]), pint(r[H["非现场检查次数"]])
    if on + off == 0: continue
    projects.append({
        "name": r[H["商业伙伴名称"]], "group": r[H["所属集团"]] or "无",
        "on_keeper": r[H["现场维护人"]] or "未分派", "off_keeper": r[H["非现场维护人"]] or "未分派",
        "grade": r[H["五级分类"]], "ctype": short_ct(r[H["客户类型"]]), "industry": r[H["行业"]],
        "expo": r[H["计划时剩余风险敞口"]], "start": pdate(r[H["最早授信开始日"]]),
        "half": pdate(r[H["期限过半时"]]), "on": on, "off": off,
    })

# ---------- 2. 2026 工作周 & 中国法定节假日(估算) ----------
holidays = set()
def add(s, e):
    d = s
    while d <= e:
        if d.weekday() < 5: holidays.add(d)
        d += timedelta(1)
add(date(2026,1,1), date(2026,1,1)); add(date(2026,2,16), date(2026,2,22))
add(date(2026,4,6), date(2026,4,6)); add(date(2026,5,1), date(2026,5,5))
add(date(2026,6,19), date(2026,6,19)); add(date(2026,9,25), date(2026,9,25))
add(date(2026,10,1), date(2026,10,7))

d = date(2026,1,1)
while d.weekday() != 0: d += timedelta(1)
mondays = []
while d.year == 2026:
    mondays.append(d); d += timedelta(7)
def blocked(mon): return any((mon+timedelta(i)) in holidays for i in range(5))
avail_weeks = [m for m in mondays if not blocked(m)]
AVAIL = len(avail_weeks)
def weeks_in_month(mth): return [m for m in avail_weeks if m.month == mth]
def half_of(mth): return 1 if mth <= 6 else 2
def fmt(mon): return f"{mon:%Y-%m-%d}~{mon+timedelta(4):%m-%d}"   # 统一格式

# ---------- 3. 时间生成(混合策略) ----------
person_week = {}          # (person, monday) 现场独占
tasks = []                # 每次检查一条

def anchor(p):
    if p["half"] and p["half"].year == 2026: return p["half"].month, "锚定期限过半"
    if p["start"]: return p["start"].month, "锚定授信周年"
    return 6, "默认年中"

def place(person, tm, hc=None):
    order, seen = [], set()
    for delta in range(0, 7):
        for mth in (tm-delta, tm+delta):
            if 1 <= mth <= 12:
                for w in weeks_in_month(mth):
                    if w in seen: continue
                    seen.add(w)
                    if hc and half_of(w.month) != hc: continue
                    order.append(w)
    for i, w in enumerate(order):
        if (person, w) not in person_week:
            return w, ("" if i == 0 else "·打散平移")
    return None, None

# 现场：紧张资源优先
for p in sorted(projects, key=lambda x: (-x["on"], x["name"])):
    if p["on"] == 0: continue
    am, basis = anchor(p)
    if p["on"] == 1: targets = [(am, None)]
    elif p["on"] == 2: targets = [(min(am,5),1), (am+6 if am+6<=12 else 9,2)]
    else:
        step = max(1,12//p["on"]); targets=[((i*step)%12+1,None) for i in range(p["on"])]
    for k,(tm,hc) in enumerate(targets):
        w, suf = place(p["on_keeper"], tm, hc)
        rec = {"p":p,"type":"现场","seq":f"{k+1}/{p['on']}","keeper":p["on_keeper"]}
        if w is None:
            rec.update(monday=None, time="—", basis="排不下(超载)", placed=False)
        else:
            person_week[(p["on_keeper"],w)] = p["name"]
            rec.update(monday=w, time=fmt(w), basis=basis+(suf or ""), placed=True)
        tasks.append(rec)

# 非现场：固定5个工作日完成窗口(非独占)，与现场错开≥1个月；全局打散到各月各周
month_off = Counter()          # 各月非现场累计(全局均衡)
mw_idx = Counter()             # 各月已用周(月内轮换不同周)
for p in sorted(projects, key=lambda x: x["name"]):
    if p["off"] == 0: continue
    sm = sorted({t["monday"].month for t in tasks if t["p"] is p and t["type"]=="现场" and t["placed"]})
    base = sum(ord(c) for c in str(p["name"])) % 12      # 稳定错相位
    for k in range(p["off"]):
        cand = [m for m in range(1,13) if all(abs(m-x)>=2 for x in sm)] or list(range(1,13))
        tm = min(cand, key=lambda m: (month_off[m], (m-1-base) % 12))   # 选最空月→全局打散
        wk = weeks_in_month(tm) or avail_weeks
        wm = wk[mw_idx[tm] % len(wk)]                     # 月内轮换周
        month_off[tm] += 1; mw_idx[tm] += 1
        soft = "" if (not sm or all(abs(tm-x)>=3 for x in sm)) else "·S1<1季度"
        tasks.append({"p":p,"type":"非现场","seq":f"{k+1}/{p['off']}","keeper":p["off_keeper"],
                      "monday":wm,"time":fmt(wm),"basis":"完成窗口"+soft,"placed":True})

# ---------- 4. 产能 ----------
site_req,site_pl,site_fail,off_req = Counter(),Counter(),Counter(),Counter()
month_load = defaultdict(Counter)
for t in tasks:
    if t["type"]=="现场":
        site_req[t["keeper"]]+=1
        if t["placed"]: site_pl[t["keeper"]]+=1; month_load[t["keeper"]][t["monday"].month]+=1
        else: site_fail[t["keeper"]]+=1
    else: off_req[t["keeper"]]+=1
people = sorted(set(list(site_req)+list(off_req)))

# ---------- 5. Excel ----------
out = Workbook()
hf=PatternFill("solid",fgColor="1F4E79"); hfont=Font(bold=True,color="FFFFFF")
red=PatternFill("solid",fgColor="F8CBAD"); yel=PatternFill("solid",fgColor="FFE699"); grn=PatternFill("solid",fgColor="C6E0B4")
def head(ws,n):
    for c in range(1,n+1):
        cell=ws.cell(1,c); cell.fill=hf; cell.font=hfont; cell.alignment=Alignment(horizontal="center")
    ws.freeze_panes="A2"

# 5a 项目视图（合并明细：项目属性 + 每次检查）
s0=out.active; s0.title="项目视图"
cols=["项目","所属集团","客户类型","五级分类","行业","剩余敞口(亿)","入池",
      "检查类型","第几次","负责人","建议时间","生成依据","覆盖状态"]
s0.append(cols)
def expo_y(p):
    e=p["expo"]; return round(e/1e8,2) if isinstance(e,(int,float)) else ""
order_tasks=sorted(tasks,key=lambda t:(str(t["p"]["group"]),t["p"]["name"],0 if t["type"]=="现场" else 1,t["seq"]))
for t in order_tasks:
    p=t["p"]; cover="✓ 已排定" if t["placed"] else "⚠ 排不下"
    s0.append([p["name"],p["group"],p["ctype"],p["grade"],p["industry"],expo_y(p),"✓",
               t["type"],t["seq"],t["keeper"],t["time"],t["basis"],cover])
    rr=s0.max_row; s0.cell(rr,7).fill=grn
    s0.cell(rr,13).fill = grn if t["placed"] else red
    if not t["placed"]: s0.cell(rr,11).fill=red
head(s0,len(cols))
for i,w in enumerate([34,24,9,8,10,11,6,9,8,10,20,18,12],1):
    s0.column_dimensions[chr(64+i)].width=w

# 5b 人员产能
s1=out.create_sheet("人员产能")
s1.append(["负责人","现场需求","现场已排","现场排不下","非现场","全年可用周","现场利用率","若非现场也独占需人周"])
for pe in sorted(people,key=lambda x:-site_req[x]):
    req,pl,fa,of=site_req[pe],site_pl[pe],site_fail[pe],off_req[pe]
    s1.append([pe,req,pl,fa,of,AVAIL,f"{pl/AVAIL*100:.0f}%",req+of]); rr=s1.max_row
    if fa>0 or req>AVAIL:
        for c in range(1,9): s1.cell(rr,c).fill=red
    elif req+of>AVAIL:
        for c in range(1,9): s1.cell(rr,c).fill=yel
head(s1,8)
for i,w in enumerate([12,10,10,12,9,12,10,20],1): s1.column_dimensions[chr(64+i)].width=w

# 5c 月度负荷_现场
s2=out.create_sheet("月度负荷_现场")
s2.append(["负责人"]+[f"{m}月" for m in range(1,13)]+["合计"])
for pe in sorted(people,key=lambda x:-site_req[x]):
    row=[pe]+[month_load[pe][m] for m in range(1,13)]; row.append(sum(row[1:])); s2.append(row)
    for c in range(2,14):
        v=s2.cell(s2.max_row,c).value
        if v and v>=4: s2.cell(s2.max_row,c).fill=red
        elif v and v>=3: s2.cell(s2.max_row,c).fill=yel
head(s2,14)

# 5d 说明
s3=out.create_sheet("说明")
for n in [
 "本表为架构验证用『整周制粗排』样例，非正式计划。",
 "Sheet：项目视图(项目×每次检查 合并明细,对应§9.2覆盖矩阵)｜人员产能｜月度负荷_现场｜说明。",
 "建议时间统一格式 2026-05-11~05-15（周一至周五5个工作日）。现场独占整周；非现场为5工作日完成窗口(非独占,O-8)。",
 f"2026全年可用工作周={AVAIL}（已扣除中国法定节假日所在周,节假日为估算值,O-9）。",
 "时间生成=混合策略：锚定期限过半/授信周年→相邻周打散；H-1上下半年、H-2错开、H-4同人现场周不重叠、H-5避节假日周 已代入。",
 "频次与负责人沿用样表既有列，未重算频次规则。『排不下』对应 Q8 需人工决定。",
 "『若非现场也独占需人周』演示 O-10：若非现场也独占则远超可用周→不可行。",
]: s3.append([n])
s3.column_dimensions["A"].width=120
out.save(OUT)

# ---------- 6. 预览 ----------
ton=sum(p["on"] for p in projects); tof=sum(p["off"] for p in projects)
print(f"入池项目={len(projects)}  现场需求={ton}  非现场需求={tof}  全年可用周={AVAIL}")
print(f"现场已排={sum(site_pl.values())}  排不下={sum(site_fail.values())}  参与人数={len(people)}")
print(f"\n项目视图共 {len(order_tasks)} 行（每行一次检查）。前 14 行：")
print(f"  {'项目':<18}{'类型':<5}{'第几次':<6}{'负责人':<6}{'建议时间':<22}{'生成依据'}")
for t in order_tasks[:14]:
    print(f"  {t['p']['name'][:16]:<18}{t['type']:<5}{t['seq']:<6}{t['keeper']:<6}{t['time']:<22}{t['basis']}")
print(f"\n已生成：{OUT}")
