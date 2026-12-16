# 市場データの記録（騰落レシオ・信用残・裁定残・PER・PBR・日米国債金利・25日移動平均乖離率・米国債逆イールド・信用買い残÷時価総額・売買代金）

[nikkei225jp.com の騰落レシオ](https://nikkei225jp.com/data/touraku.php) の元データ（東証プライムの値上がり・値下がり銘柄数）を毎営業日 GitHub Actions で取得し、`data/` に蓄積します。

- チャート: GitHub Pages でタブ切り替え
  - `index.html` 騰落レシオ（25 / 15 / 10 / 6 日 + 日経225）
  - `sinyou.html` 信用残・信用倍率・信用評価損益率（週次、[元ページ](https://nikkei225jp.com/data/sinyou.php)）
  - `saitei.html` 裁定買い残・売り残（金額は週次・株数は日次、[元ページ](https://nikkei225jp.com/data/saitei.php)）
  - `per.html` / `pbr.html` / `kokusai.html` 日経225 PER・PBR（加重平均/指数ベース）、日米10年国債利回り・日米金利差・イールドスプレッド（日次、[元ページ](https://nikkei225jp.com/data/per.php)、米国債は [FRED DGS10](https://fred.stlouisfed.org/series/DGS10)）
  - `kairi.html` 日経225の25日移動平均乖離率（日次）。`data/valuation.json` の日経225終値から画面側で計算するので、取得処理の追加はなし。+5%以上を買われすぎ、−5%以下を売られすぎとして色分け
  - `gyaku.html` 米国債の逆イールド。長短金利差（10年−2年・10年−3カ月）に景気後退期の帯を重ねたチャート、3カ月〜30年のイールドカーブ（基準日・1年前・3年前）（日次、[FRED](https://fred.stlouisfed.org/categories/115) の DGS3MO/DGS2/DGS5/DGS10/DGS30、景気後退期は USREC）
  - `kaizan.html` 信用買い残 ÷ プライム時価総額（週次）。時価総額は [JPX 市場別時価総額](https://www.jpx.co.jp/markets/statistics-equities/misc/02.html) の月末値（2022年3月以前は東証一部）。週ごとの値は直前の月末の時価総額を日経225の値動きで伸び縮みさせた推定値で、月末の公表値で計算した点も重ねる
  - `baibai.html` 東証3市場（プライム・スタンダード・グロース）の売買代金と出来高（日次、2022年4月〜、[元ページ](https://nikkei225jp.com/data/vol.php)）。プライムは25日平均と、過去1年の上位/下位10%の色分け付き
  - `keizai.html` 経済指標カレンダー（月ごとのカレンダー。米国の主要指標・日本の重要指標・SQ/休場日、時刻は日本時間）。予定は `scripts/build_calendar.py` に各機関の公式発表から書き写してあり、新しい予定が出たら追記して `python3 scripts/build_calendar.py` で `data/calendar.json` を作り直す
    - 予定を押すと結果・予想・前回と過去の推移のチャートが出る。数字は `scripts/fetch_indicators.py` が FRED（米国）・e-Stat（日本CPI）・日銀 API（企業物価指数・コールレート）から取って `data/indicators.json` に保存（毎日の更新に加え、毎朝 7:10 と平日 9:20 にも `.github/workflows/indicators.yml` で取得）。予想は外為どっとコムの指標カレンダーへのリンク
- データ: [`data/touraku.csv`](data/touraku.csv)、[`data/sinyou.csv`](data/sinyou.csv)、[`data/saitei.csv`](data/saitei.csv)、[`data/valuation.csv`](data/valuation.csv)、[`data/us10y.csv`](data/us10y.csv)、[`data/yield.csv`](data/yield.csv)、[`data/jika.csv`](data/jika.csv)、[`data/vol.csv`](data/vol.csv)（画面用は同名の `.json`）
  - 信用残の金額は億円、株数は千株。2009年6月以降の週次データ
  - 裁定残の金額は億円（2024年10月〜）、株数は千株（2025年11月〜）
  - valuation: PER/PBR/配当利回り（_w=加重平均, _i=指数ベース）と10年国債利回り(%)。2009年6月〜
- 取得: `.github/workflows/update.yml` が平日 18:40 / 21:10 JST に実行。Actions タブから手動実行も可

元サイトは直近約2年分のみ配信しているため、2024年10月以降が初期データです。以降は毎日追記されるので2年を超えて履歴が残ります。

## メモ機能

各タブの見出しの右にある「📝 騰落レシオのメモ」のようなボタンを押すと、メモページ（`memo.html`）がそのタブで絞り込まれて開きます。メモページでは「すべて」や各タブ、どのタブでもない「共通」に切り替えられます。文章に画像と PDF（貼り付け・ドラッグ・「画像・PDF を追加」ボタン）を付けられ、PDF は1ページ目が画像のように表示され、タップすると全体が開きます。メモは保有株管理アプリと同じ Supabase に保存されるので、iPhone・iPad・PC のどれで書いても同期します。本人しか読めません（ファイルも非公開の置き場所に保存）。画像は長い辺 1800px までに縮め、PDF は 20MB まで。

使い始めるとき（1回だけ）:
1. Supabase の SQL Editor で [`supabase/notes.sql`](supabase/notes.sql) を全部貼り付けて Run
2. [`assets/notes-config.js`](assets/notes-config.js) に Project URL と publishable（anon）キーを入れる（secret / service_role キーは入れない）
3. メモページで、保有株管理アプリと同じメールアドレス・パスワードでログイン

騰落レシオ(N日) = N日間の値上がり銘柄数合計 ÷ 値下がり銘柄数合計 × 100

```
python3 scripts/fetch.py          # 騰落レシオを手動更新
python3 scripts/fetch_sinyou.py   # 信用残を手動更新
python3 scripts/fetch_saitei.py   # 裁定残を手動更新
python3 scripts/fetch_valuation.py   # PER・PBR・国債利回りを手動更新
python3 scripts/fetch_us10y.py       # 米国10年債利回りを手動更新
python3 scripts/fetch_yield.py       # 米国債利回り（逆イールド用）を手動更新
python3 scripts/fetch_jika.py        # 東証の市場別時価総額（月末）を手動更新（要 openpyxl）
python3 scripts/fetch_vol.py         # 東証3市場の売買代金・出来高を手動更新
python3 scripts/build_calendar.py    # 経済指標カレンダーの予定表を作り直す
python3 scripts/fetch_indicators.py  # 経済指標の結果・推移を手動更新
```
