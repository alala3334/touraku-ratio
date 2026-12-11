// 各ページ共通のヘルパー（色トークンの読み出し、数値整形、チャートの基本設定）
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const fmt = (v, d = 2) => v == null ? '-' : Number(v).toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v, d = 2) => v == null || !isFinite(v) ? '-' : (v >= 0 ? '+' : '') + fmt(v, d) + '%';

// digits: 縦軸の小数点以下の桁数（桁区切り付きで表示）
function chartOptions(digits = 2) {
  return {
    autoSize: true,
    layout: { background: { color: css('--surface-1') }, textColor: css('--text-secondary'), fontSize: 13 },
    grid: { vertLines: { visible: false }, horzLines: { color: css('--grid') } },
    rightPriceScale: { borderVisible: false, minimumWidth: 70 },
    timeScale: { borderVisible: false },
    // 十字カーソルの目盛りラベル（その位置の数字・日付）は黄色地に黒文字
    crosshair: {
      mode: LightweightCharts.CrosshairMode.Magnet,
      vertLine: { labelBackgroundColor: '#FFD43B' },
      horzLine: { labelBackgroundColor: '#FFD43B' },
    },
    localization: { locale: 'ja-JP', dateFormat: 'yyyy/MM/dd', priceFormatter: v => fmt(v, digits) },
    handleScale: { axisPressedMouseMove: { price: false } },
  };
}

// 複数チャートの表示範囲を同期する
function syncTimeScales(charts) {
  let syncing = false;
  for (const a of charts) a.timeScale().subscribeVisibleLogicalRangeChange(r => {
    if (syncing || !r) return;
    syncing = true;
    for (const b of charts) if (b !== a) b.timeScale().setVisibleLogicalRange(r);
    syncing = false;
  });
}

// タブが画面幅に収まらないとき、今のページのタブが見える位置まで横スクロールする
document.addEventListener('DOMContentLoaded', () => {
  const cur = document.querySelector('.tabs [aria-current="page"]');
  if (cur) cur.parentElement.scrollLeft = cur.offsetLeft - 16;
});

// タイルの大きな数字が箱からはみ出すときだけ、入る大きさまで文字を小さくする
function fitTiles() {
  document.querySelectorAll('.tile .value').forEach(v => {
    v.style.fontSize = '';
    let size = parseFloat(getComputedStyle(v).fontSize);
    while (v.scrollWidth > v.clientWidth + 1 && size > 16) { size -= 1; v.style.fontSize = size + 'px'; }
  });
}
document.addEventListener('DOMContentLoaded', () => {
  const tiles = document.getElementById('tiles');
  if (!tiles) return;
  new MutationObserver(fitTiles).observe(tiles, { childList: true, subtree: true, characterData: true });
  addEventListener('resize', fitTiles);
  fitTiles();
});
