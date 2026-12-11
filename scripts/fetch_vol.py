#!/usr/bin/env python3
"""東証3市場（プライム・スタンダード・グロース）の売買代金と出来高（日次）を取得し、data/ に蓄積する。

元データ: https://nikkei225jp.com/data/vol.php が読み込む VOL.json。
列（同ページの読み込み処理より）: 0=日時(ms) 1=日経225終値 2=TOPIX終値
  6/7=プライムの出来高(百万株)/売買代金(百万円) 8/9=スタンダード 10/11=グロース。
3市場に分かれた 2022年4月4日以降を保存し、取得した行は日付単位で上書き・追加する。
画面と CSV では売買代金を億円で持つ（百万円 ÷ 100）。
"""
import csv
import json
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

SRC = "https://nikkei225jp.com/_data/_nfsDATA/json_DAY/VOL.json"
REFERER = "https://nikkei225jp.com/data/vol.php"
START = "2022-04-04"
JST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
CSV_PATH = ROOT / "data" / "vol.csv"
JSON_PATH = ROOT / "data" / "vol.json"
# *_value: 売買代金(億円)、*_volume: 出来高(百万株)
FIELDS = ["date", "nikkei", "topix", "prime_value", "prime_volume", "std_value", "std_volume", "growth_value", "growth_volume"]
COLS = {"nikkei": 1, "topix": 2, "prime_volume": 6, "prime_value": 7, "std_volume": 8, "std_value": 9, "growth_volume": 10, "growth_value": 11}


def fetch():
    req = urllib.request.Request(SRC, headers={"User-Agent": "Mozilla/5.0 (touraku-ratio recorder)", "Referer": REFERER})
    with urllib.request.urlopen(req, timeout=60) as r:
        text = r.read().decode("utf-8")
    m = re.search(r"=\s*(\[.*\])\s*;?\s*$", text, re.S)
    if not m:
        raise RuntimeError("VOL_DAILY 配列が見つかりません")
    # 空欄 (",,") や "" が混じるので null に置き換えてから JSON として読む
    body = re.sub(r"(?<=[\[,])\s*(?=[,\]])", "null", m.group(1))
    rows = json.loads(body)

    def num(v):
        return v if isinstance(v, (int, float)) and v > 0 else None

    out = {}
    for row in rows:
        date = datetime.fromtimestamp(row[0] / 1000, JST).date().isoformat()
        if date < START or num(row[COLS["prime_value"]]) is None:
            continue
        rec = {"date": date}
        for k, i in COLS.items():
            v = num(row[i]) if i < len(row) else None
            # 売買代金は百万円 → 億円
            rec[k] = round(v / 100, 2) if v is not None and k.endswith("_value") else v
        out[date] = rec
    if not out:
        raise RuntimeError("売買代金のデータが読み取れませんでした")
    return out


def load():
    if not CSV_PATH.exists():
        return {}
    with CSV_PATH.open(newline="") as f:
        return {r["date"]: {k: (r[k] if k == "date" else (float(r[k]) if r[k] else None)) for k in FIELDS} for r in csv.DictReader(f)}


def save(data):
    dates = sorted(data)
    CSV_PATH.parent.mkdir(exist_ok=True)
    with CSV_PATH.open("w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(FIELDS)
        for d in dates:
            w.writerow(["" if data[d].get(k) is None else data[d][k] for k in FIELDS])
    payload = {
        "source": REFERER,
        "updated": datetime.now(JST).isoformat(timespec="minutes"),
        "fields": FIELDS,
        "rows": [[data[d].get(k) for k in FIELDS] for d in dates],
    }
    JSON_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")


def main():
    data = load()
    before = len(data)
    data.update(fetch())
    save(data)
    last = data[max(data)]
    print(f"{len(data)} 日分 (+{len(data) - before})  最新 {last['date']}  プライム売買代金={last['prime_value']:,.0f}億円  出来高={last['prime_volume']:,.0f}百万株")


if __name__ == "__main__":
    sys.exit(main())
