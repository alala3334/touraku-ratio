"""経済指標カレンダーの予定表（data/calendar.json）を作る。

予定日は各機関の公式発表をもとに、ここに手で書き写している（年に数回、新しい予定が出たら追記する）。
時刻は米国の指標は米東部時間で書き、日本時間に直して保存する（夏時間も反映され、日付が翌日にずれることもある）。

出典
- FOMC: FRB  https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm
  （議事録は会合の3週間後の 14:00 に公表される慣例から計算）
- 雇用統計・CPI・PPI・小売売上高・GDP・PCE: OMB「Principal Federal Economic Indicators 2027」
  https://www.whitehouse.gov/wp-content/uploads/2026/10/FY2027-PFEI.pdf
  BEA https://www.bea.gov/news/schedule/next-year（GDP が速報・改定・確報のどれか）
  2026年12月分は FRED のリリースカレンダー https://fred.stlouisfed.org/releases/calendar
- ISM: https://www.ismworld.org/supply-management-news-and-reports/reports/rob-report-calendar/
- 日銀会合: https://www.boj.or.jp/mopo/mpmsche_minu/index.htm
- 短観・企業物価指数: 日銀「統計データの公表・掲載予定」 https://www.boj.or.jp/statistics/outline/index.htm
- 全国CPI: e-Stat https://www.e-stat.go.jp/release-calendar/statistics/00200573
- GDP速報: 内閣府 https://www.esri.cao.go.jp/jp/sna/kouhyou/kouhyou_top.html
- 東証休場日: https://www.jpx.co.jp/corporate/about-jpx/calendar/index.html
- 米国市場休場日: https://www.nyse.com/markets/hours-calendars
- SQ: 毎月第2金曜（休場日なら前営業日）。3・6・9・12月はメジャーSQ
"""
import datetime as dt
import json
import os
from zoneinfo import ZoneInfo

ET = ZoneInfo('America/New_York')
JST = ZoneInfo('Asia/Tokyo')
START, END = dt.date(2026, 12, 1), dt.date(2027, 12, 31)
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'calendar.json')

events = []


def add(date, time, title, cat, level=2, note='', ind=None, period=None):
    """date: 日本時間の日付、time: 'HH:MM'（日本時間）・'昼ごろ'・''（時刻なし）、level: 1=最重要 2=重要 3=参考"""
    e = {'date': date.isoformat(), 'time': time, 'title': title, 'cat': cat, 'level': level, 'note': note}
    if ind:  # 画面で「結果・前回・過去の推移」を出すための指標の種類と、その発表が何月分（何期分）か
        e['ind'] = ind
        if period:
            e['period'] = period
    events.append(e)


def us(y, m, d, hhmm, title, level=2, note='', **kw):
    """米東部時間で書いた予定を日本時間に直して追加する"""
    h, mi = map(int, hhmm.split(':'))
    t = dt.datetime(y, m, d, h, mi, tzinfo=ET).astimezone(JST)
    add(t.date(), t.strftime('%H:%M'), title, 'us', level, note, **kw)


def jp(y, m, d, hhmm, title, level=2, note='', **kw):
    add(dt.date(y, m, d), hhmm, title, 'jp', level, note, **kw)


def prev_month(y, m):
    """発表月の前月（'YYYY-MM'）。月次の指標は前月分が発表される"""
    return f'{y - 1}-12' if m == 1 else f'{y}-{m - 1:02d}'


def quarter(note):
    """'7-9月期' と発表日から 'YYYY-Qn' を作る（10-12月期の発表は翌年になる）"""
    return {'1-3': 'Q1', '4-6': 'Q2', '7-9': 'Q3', '10-12': 'Q4'}[note.replace('月期', '')]


def monthly(year, days, months=range(1, 13)):
    return [(year, m, d) for m, d in zip(months, days) if d]


# ---------------- 米国 ----------------
# FOMC（2日目の 14:00 ET に声明、14:30 から議長会見）。* は経済見通し（ドットチャート）あり
FOMC = [((2026, 12, 8), (2026, 12, 9), True),
        ((2027, 1, 26), (2027, 1, 27), False), ((2027, 3, 16), (2027, 3, 17), True),
        ((2027, 4, 27), (2027, 4, 28), False), ((2027, 6, 8), (2027, 6, 9), True),
        ((2027, 7, 27), (2027, 7, 28), False), ((2027, 9, 14), (2027, 9, 15), True),
        ((2027, 10, 26), (2027, 10, 27), False), ((2027, 11, 16), (2027, 11, 17), True)]
for d1, d2, sep in FOMC:
    a, b = dt.date(*d1), dt.date(*d2)
    us(*d2, '14:00', 'FOMC 政策金利発表', 1, ind='us_fomc', period=b.isoformat(), note=
       f'会合 {a.month}/{a.day}〜{b.month}/{b.day}（米国時間）。30分後から議長会見' + ('。経済見通し（ドットチャート）あり' if sep else ''))
    mins = b + dt.timedelta(days=21)
    us(mins.year, mins.month, mins.day, '14:00', 'FOMC 議事録', 3, f'{b.month}/{b.day} の会合の議事録', ind='us_minutes')

# 雇用統計（前月分）
for y, m, d in [(2026, 12, 4)] + monthly(2027, [8, 5, 5, 2, 7, 4, 2, 6, 3, 8, 5, 3]):
    us(y, m, d, '8:30', '米 雇用統計', 1, '非農業部門雇用者数・失業率・平均時給', ind='us_jobs', period=prev_month(y, m))
# CPI
for y, m, d in [(2026, 12, 10)] + monthly(2027, [13, 11, 10, 13, 12, 10, 14, 11, 14, 14, 10, 10]):
    us(y, m, d, '8:30', '米 CPI（消費者物価指数）', 1, ind='us_cpi', period=prev_month(y, m))
# PPI
for y, m, d in [(2026, 12, 15)] + monthly(2027, [14, 12, 12, 14, 13, 11, 15, 10, 10, 15, 12, 15]):
    us(y, m, d, '8:30', '米 PPI（生産者物価指数）', 2, ind='us_ppi', period=prev_month(y, m))
# 小売売上高
for y, m, d in [(2026, 12, 16)] + monthly(2027, [15, 17, 16, 16, 14, 16, 16, 16, 16, 15, 16, 15]):
    us(y, m, d, '8:30', '米 小売売上高', 2, ind='us_retail', period=prev_month(y, m))
# GDP（BEA の予定表で速報・改定・確報を確認）
GDP = [((2026, 12, 23), '確報', '7-9月期'),
       ((2027, 1, 28), '速報', '10-12月期'), ((2027, 2, 25), '改定値', '10-12月期'), ((2027, 3, 31), '確報', '10-12月期'),
       ((2027, 4, 29), '速報', '1-3月期'), ((2027, 5, 27), '改定値', '1-3月期'), ((2027, 6, 25), '確報', '1-3月期'),
       ((2027, 7, 29), '速報', '4-6月期'), ((2027, 8, 25), '改定値', '4-6月期'), ((2027, 9, 30), '確報', '4-6月期'),
       ((2027, 10, 28), '速報', '7-9月期'), ((2027, 11, 24), '改定値', '7-9月期'), ((2027, 12, 22), '確報', '7-9月期')]
for (y, m, d), kind, q in GDP:
    py = y - 1 if q == '10-12月期' else y
    us(y, m, d, '8:30', f'米 GDP（{kind}）', 1 if kind == '速報' else 2, q, ind='us_gdp', period=f'{py}-{quarter(q)}')
# PCE（個人所得・個人消費支出。FRB が重視する物価指標）
for y, m, d in [(2026, 12, 23)] + monthly(2027, [28, 25, 31, 29, 27, 25, 29, 25, 30, 28, 24, 22]):
    us(y, m, d, '8:30', '米 PCE物価指数', 2, '個人所得・個人消費支出と同時に発表', ind='us_pce', period=prev_month(y, m))
# ISM 景況感（製造業・非製造業）
ISM_M = [(1, 5), (2, 1), (3, 1), (4, 1), (5, 3), (6, 1), (7, 1), (8, 2), (9, 1), (10, 1), (11, 1), (12, 1)]
ISM_S = [(1, 7), (2, 3), (3, 3), (4, 5), (5, 5), (6, 3), (7, 6), (8, 4), (9, 3), (10, 5), (11, 3), (12, 3)]
for m, d in ISM_M:
    us(2027, m, d, '10:00', '米 ISM製造業景況指数', 2, ind='us_ism')
for m, d in ISM_S:
    us(2027, m, d, '10:00', '米 ISM非製造業景況指数', 2, ind='us_ism')

# ---------------- 日本 ----------------
# 日銀 金融政策決定会合（2日目の昼ごろ結果、15:30 から総裁会見）。1・4・7・10月は展望レポートあり
BOJ = [((2026, 12, 17), (2026, 12, 18)),
       ((2027, 1, 21), (2027, 1, 22)), ((2027, 3, 17), (2027, 3, 18)), ((2027, 4, 27), (2027, 4, 28)),
       ((2027, 6, 10), (2027, 6, 11)), ((2027, 7, 21), (2027, 7, 22)), ((2027, 9, 21), (2027, 9, 22)),
       ((2027, 10, 28), (2027, 10, 29)), ((2027, 12, 16), (2027, 12, 17))]
for d1, d2 in BOJ:
    a, b = dt.date(*d1), dt.date(*d2)
    outlook = b.month in (1, 4, 7, 10)
    jp(*d2, '昼ごろ', '日銀 金融政策決定会合 結果', 1, ind='jp_boj', note=
       f'会合 {a.month}/{a.day}〜{b.month}/{b.day}。結果は昼ごろ（時刻は決まっていない）、15:30 から総裁会見'
       + ('。展望レポートあり' if outlook else ''))
# 全国CPI
for y, m, d in [(2026, 12, 18), (2027, 1, 22), (2027, 2, 19), (2027, 3, 19)]:
    jp(y, m, d, '08:30', '日本 全国CPI', 2, ind='jp_cpi', period=prev_month(y, m))
# GDP速報
for (y, m, d), kind, q in [((2027, 2, 15), '1次速報', '10-12月期'), ((2027, 3, 9), '2次速報', '10-12月期'),
                           ((2027, 6, 8), '2次速報', '1-3月期')]:
    py = y - 1 if q == '10-12月期' else y
    jp(y, m, d, '08:50', f'日本 GDP（{kind}）', 2, q, ind='jp_gdp', period=f'{py}-{quarter(q)}')
# 日銀短観
for (y, m, d), q in [((2026, 12, 14), '12月調査'), ((2027, 4, 1), '3月調査')]:
    jp(y, m, d, '08:50', '日銀短観', 2, q, ind='jp_tankan')
# 企業物価指数（日本の PPI。前月分）。日銀「統計データの公表・掲載予定」より
for y, m, d in [(2026, 12, 10), (2027, 1, 14), (2027, 2, 10), (2027, 3, 10), (2027, 4, 12), (2027, 5, 17), (2027, 6, 10)]:
    jp(y, m, d, '08:50', '日本 企業物価指数（PPI）', 2, '国内企業物価指数。企業どうしで取引するモノの値段', ind='jp_ppi', period=prev_month(y, m))

# ---------------- 市場 ----------------
TSE_HOLIDAYS = {  # 東証の休場日（土日以外）
    '2026-12-31': '年末休業',
    '2027-01-01': '元日', '2027-01-11': '成人の日', '2027-02-11': '建国記念の日', '2027-02-23': '天皇誕生日',
    '2027-03-22': '振替休日', '2027-04-29': '昭和の日', '2027-05-03': '憲法記念日', '2027-05-04': 'みどりの日',
    '2027-05-05': 'こどもの日', '2027-07-19': '海の日', '2027-08-11': '山の日', '2027-09-20': '敬老の日',
    '2027-09-23': '秋分の日', '2027-10-11': 'スポーツの日', '2027-11-03': '文化の日', '2027-11-23': '勤労感謝の日',
    '2027-12-31': '年末休業',
}
for ds, name in TSE_HOLIDAYS.items():
    add(dt.date.fromisoformat(ds), '', '東証 休場', 'mkt', 2, name)

US_HOLIDAYS = {  # ニューヨーク市場の休場日（米国の日付）
    '2026-12-25': 'クリスマス',
    '2027-01-01': '元日', '2027-01-18': 'キング牧師記念日', '2027-02-15': 'ワシントン誕生日', '2027-03-26': '聖金曜日',
    '2027-05-31': 'メモリアルデー', '2027-06-18': 'ジューンティーンス（振替）', '2027-07-05': '独立記念日（振替）',
    '2027-09-06': 'レーバーデー', '2027-11-25': '感謝祭', '2027-12-24': 'クリスマス（振替）',
}
for ds, name in US_HOLIDAYS.items():
    add(dt.date.fromisoformat(ds), '', '米国市場 休場', 'mkt', 2, name)
for ds in ['2026-12-24', '2027-11-26']:
    add(dt.date.fromisoformat(ds), '', '米国市場 短縮取引', 'mkt', 3, '午後1時（米東部時間）で取引終了')

# SQ（第2金曜。東証の休場日なら前の営業日）
def is_business_day(d):
    return d.weekday() < 5 and d.isoformat() not in TSE_HOLIDAYS and not (d.month == 1 and d.day <= 3)

for y, m in [(2026, 12)] + [(2027, mm) for mm in range(1, 13)]:
    d = dt.date(y, m, 1)
    d += dt.timedelta(days=(4 - d.weekday()) % 7 + 7)  # 第2金曜
    while not is_business_day(d):
        d -= dt.timedelta(days=1)
    major = m in (3, 6, 9, 12)
    add(d, '', 'メジャーSQ' if major else 'SQ', 'mkt', 1 if major else 3,
        '先物・オプションの清算日（寄り付きの値段で決まる）' + ('。先物とオプションが重なる' if major else '。オプションのみ'))

events = [e for e in events if START.isoformat() <= e['date'] <= END.isoformat()]
order = {'us': 0, 'jp': 1, 'mkt': 2}
events.sort(key=lambda e: (e['date'], e['time'] or '99', order[e['cat']]))
out = {
    'updated': dt.datetime.now(JST).isoformat(timespec='minutes'),
    'range': [START.isoformat(), END.isoformat()],
    'note': '予定は各機関の公式発表をもとにしています。変更されることがあります。時刻は日本時間です。',
    'events': events,
}
with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
print(f'{len(events)} 件 → data/calendar.json')
