#!/usr/bin/env python3
"""経済指標カレンダーで「結果・前回・過去の推移」を出すための指標データを集めて data/indicators.json に保存する。

元データ
- 米国: セントルイス連銀 FRED（雇用統計・CPI・PPI・小売売上高・PCE・GDP・政策金利）
- 日本 CPI: 総務省統計局の長期時系列（e-Stat の「中分類指数 前年同月比」CSV）
- 日本 企業物価指数・コールレート: 日本銀行 時系列統計データ検索サイトの API
- 日本 GDP: FRED の JPNRGDPEXP（内閣府の実質GDP、季節調整済）から前期比年率を計算

どれか1つの取得に失敗しても、その系列は前回保存した値を使い続ける（ほかの系列は更新する）。
"""
import csv
import functools
import io
import json
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

UA = "touraku-ratio-recorder/1.0 (+https://github.com/alala3334/touraku-ratio)"
JST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "indicators.json"
START = "2000-01"  # これより前は保存しない（前年比の計算には1年前から使う）
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={id}&cosd=1999-01-01"
BOJ_API = "https://www.stat-search.boj.or.jp/api/v1/getDataCode?format=json&lang=jp&db={db}&code={code}&startDate=199901"
ESTAT_LIST = ("https://www.e-stat.go.jp/stat-search/files?page=1&toukei=00200573&tstat=000001243876&cycle=0"
              "&tclass1=000001243880&tclass2=000001243881&tclass3=000001243883&tclass4=000001243886&layout=datalist&tclass5val=0")
ESTAT_FILE = "https://www.e-stat.go.jp/stat-search/file-download?statInfId={id}&fileKind=1"


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=90) as r:
        return r.read()


# ---------- 取得 ----------
@functools.lru_cache(maxsize=None)
def fred(series_id):
    """FRED の系列を {期間: 値} で返す。月次は 'YYYY-MM'、四半期は 'YYYY-Qn'、日次は 'YYYY-MM-DD'。"""
    rows = csv.DictReader(io.StringIO(get(FRED.format(id=series_id)).decode("utf-8")))
    out = {}
    for row in rows:
        v = row[series_id]
        if v in ("", "."):
            continue
        out[row["observation_date"]] = float(v)
    if not out:
        raise RuntimeError(f"{series_id} が空です")
    return out


def monthly(d):
    return {k[:7]: v for k, v in d.items()}


def quarterly(d):
    return {f"{k[:4]}-Q{(int(k[5:7]) - 1) // 3 + 1}": v for k, v in d.items()}


@functools.lru_cache(maxsize=None)
def boj(db, code):
    data = json.loads(get(BOJ_API.format(db=db, code=code)).decode("utf-8"))
    r = data["RESULTSET"][0]["VALUES"]
    out = {f"{str(d)[:4]}-{str(d)[4:6]}": v for d, v in zip(r["SURVEY_DATES"], r["VALUES"]) if v is not None}
    if not out:
        raise RuntimeError(f"日銀 {code} が空です")
    return out


def jp_cpi():
    """全国 CPI の前年同月比（総合・生鮮食品を除く総合・生鮮食品及びエネルギーを除く総合）。"""
    page = get(ESTAT_LIST).decode("utf-8")
    m = re.search(r"中分類指数\s*前年同月比.*?statInfId=(\d+)", page, re.S)  # 間は全角スペース
    if not m:
        raise RuntimeError("e-Stat で CPI の前年同月比ファイルが見つかりません")
    text = get(ESTAT_FILE.format(id=m.group(1))).decode("cp932")
    rows = list(csv.reader(io.StringIO(text)))
    head = rows[0]
    cols = {"jp_cpi": head.index("総合"), "jp_core": head.index("生鮮食品を除く総合"),
            "jp_corecore": head.index("生鮮食品及びエネルギーを除く総合")}
    out = {k: {} for k in cols}
    for row in rows:
        if not re.fullmatch(r"\d{6}", row[0] if row else ""):
            continue
        ym = f"{row[0][:4]}-{row[0][4:]}"
        for k, i in cols.items():
            if i < len(row) and row[i] not in ("", "-"):
                out[k][ym] = float(row[i])
    return out


# ---------- 計算 ----------
def shift(period, n):
    """'YYYY-MM' / 'YYYY-Qn' を n 期ずらす。"""
    if "-Q" in period:
        y, q = int(period[:4]), int(period[-1])
        i = y * 4 + q - 1 + n
        return f"{i // 4}-Q{i % 4 + 1}"
    y, m = int(period[:4]), int(period[5:7])
    i = y * 12 + m - 1 + n
    return f"{i // 12}-{i % 12 + 1:02d}"


def yoy(d, lag=12):
    return {k: (v / d[shift(k, -lag)] - 1) * 100 for k, v in d.items() if shift(k, -lag) in d}


def mom(d):
    return {k: (v / d[shift(k, -1)] - 1) * 100 for k, v in d.items() if shift(k, -1) in d}


def diff(d, scale=1):
    return {k: (v - d[shift(k, -1)]) * scale for k, v in d.items() if shift(k, -1) in d}


def annualized(d):
    return {k: ((v / d[shift(k, -1)]) ** 4 - 1) * 100 for k, v in d.items() if shift(k, -1) in d}


def policy_daily(d):
    """日次の政策金利から、変わった日だけを残す（データを小さくする）。"""
    out, last = {}, None
    for k in sorted(d):
        if d[k] != last:
            out[k] = d[k]
            last = d[k]
    out[max(d)] = d[max(d)]  # 最新日も残す
    return out


# 系列の定義: id → (名前, 単位, 小数点以下の桁, 取得して計算する関数)
SERIES = {
    "us_cpi_yoy": ("CPI 総合（前年比）", "%", 1, lambda: yoy(monthly(fred("CPIAUCSL")))),
    "us_cpi_mom": ("CPI 総合（前月比）", "%", 1, lambda: mom(monthly(fred("CPIAUCSL")))),
    "us_core_cpi_yoy": ("コアCPI（前年比）", "%", 1, lambda: yoy(monthly(fred("CPILFESL")))),
    "us_core_cpi_mom": ("コアCPI（前月比）", "%", 1, lambda: mom(monthly(fred("CPILFESL")))),
    "us_ppi_yoy": ("PPI 最終需要（前年比）", "%", 1, lambda: yoy(monthly(fred("PPIFID")))),
    "us_ppi_mom": ("PPI 最終需要（前月比）", "%", 1, lambda: mom(monthly(fred("PPIFID")))),
    "us_core_ppi_yoy": ("コアPPI（前年比）", "%", 1, lambda: yoy(monthly(fred("PPIFES")))),
    "us_retail_mom": ("小売売上高（前月比）", "%", 1, lambda: mom(monthly(fred("RSAFS")))),
    "us_pce_yoy": ("PCE物価指数（前年比）", "%", 1, lambda: yoy(monthly(fred("PCEPI")))),
    "us_core_pce_yoy": ("コアPCE物価指数（前年比）", "%", 1, lambda: yoy(monthly(fred("PCEPILFE")))),
    "us_core_pce_mom": ("コアPCE物価指数（前月比）", "%", 1, lambda: mom(monthly(fred("PCEPILFE")))),
    "us_nfp": ("非農業部門雇用者数（前月差）", "万人", 1, lambda: diff(monthly(fred("PAYEMS")), 0.1)),
    "us_unrate": ("失業率", "%", 1, lambda: monthly(fred("UNRATE"))),
    "us_ahe_yoy": ("平均時給（前年比）", "%", 1, lambda: yoy(monthly(fred("CES0500000003")))),
    "us_gdp": ("実質GDP（前期比年率）", "%", 1, lambda: quarterly(fred("A191RL1Q225SBEA"))),
    "us_ffr": ("政策金利（誘導目標の上限）", "%", 2, lambda: policy_daily(fred("DFEDTARU"))),
    "jp_ppi_yoy": ("国内企業物価指数（前年比）", "%", 1, lambda: yoy(boj("PR01", "PRCG20_2200000000"))),
    "jp_ppi_mom": ("国内企業物価指数（前月比）", "%", 1, lambda: mom(boj("PR01", "PRCG20_2200000000"))),
    "jp_call": ("無担保コール翌日物（月平均）", "%", 3, lambda: boj("FM02", "STRACLUCON")),
    "jp_gdp": ("実質GDP（前期比年率）", "%", 1, lambda: annualized(quarterly(fred("JPNRGDPEXP")))),
}
CPI_NAMES = {"jp_cpi": "全国CPI 総合（前年比）", "jp_core": "コアCPI（生鮮食品を除く、前年比）",
             "jp_corecore": "コアコアCPI（生鮮食品・エネルギーを除く、前年比）"}


def main():
    old = {}
    if OUT.exists():
        old = json.loads(OUT.read_text(encoding="utf-8")).get("series", {})
    series, failed = {}, []

    def keep(sid, name, unit, digits, data):
        pts = sorted((k, round(v, 4)) for k, v in data.items() if k >= START)
        series[sid] = {"name": name, "unit": unit, "digits": digits, "points": [list(p) for p in pts]}

    for sid, (name, unit, digits, fn) in SERIES.items():
        try:
            keep(sid, name, unit, digits, fn())
        except Exception as e:  # 取れなければ前回の値を使う
            failed.append(f"{sid}: {e}")
            if sid in old:
                series[sid] = old[sid]
    try:
        for sid, data in jp_cpi().items():
            keep(sid, CPI_NAMES[sid], "%", 1, data)
    except Exception as e:
        failed.append(f"jp_cpi: {e}")
        for sid in CPI_NAMES:
            if sid in old:
                series[sid] = old[sid]

    if failed:
        print("取得できなかった系列（前回の値を使用）:", *failed, sep="\n  ", file=sys.stderr)
    if series == old:
        print("変更なし")
        return
    out = {"updated": datetime.now(JST).isoformat(timespec="minutes"), "series": series}
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    for sid, s in series.items():
        last = s["points"][-1] if s["points"] else None
        print(f"{sid:18s} {len(s['points']):5d} 件  最新 {last}")


if __name__ == "__main__":
    main()
