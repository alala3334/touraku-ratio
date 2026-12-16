// 各タブの見出しの横に「📝 騰落レシオのメモ」のようなボタンを出す。押すとメモページ（memo.html）がそのタブで絞り込まれて開く。
// ログイン済みなら件数も出す（Supabase の部品は読み込まず、保存済みのログイン情報で件数だけ問い合わせる）。
window.NOTE_PAGES = [
  ['index', '騰落レシオ'], ['sinyou', '信用残'], ['saitei', '裁定残'], ['per', 'PER'], ['pbr', 'PBR'],
  ['kokusai', '国債金利'], ['kairi', '乖離率'], ['gyaku', '逆イールド'], ['kaizan', '買残比率'], ['baibai', '売買代金'], ['keizai', '経済指標'], ['general', '共通'],
];

(() => {
  // 「…/touraku-ratio/」「…/touraku-ratio」（最後の / なし）「…/index.html」はどれも騰落レシオのページ
  const last = location.pathname.split('/').pop();
  const page = /\.html$/.test(last) ? last.replace(/\.html$/, '') : 'index';
  if (page === 'memo' || !window.NOTE_PAGES.some(p => p[0] === page)) return;

  function add() {
    const header = document.querySelector('main header');
    if (!header) return;
    const count = document.createElement('span');
    count.className = 'n';
    const a = document.createElement('a');
    a.className = 'memo-link';
    a.href = 'memo.html?page=' + page;
    a.append(`📝 ${window.NOTE_PAGES.find(p => p[0] === page)[1]}のメモ`, count);
    header.prepend(a);
    showCount(count);
  }

  async function showCount(target) {
    const cfg = window.NOTES_CONFIG || {};
    if (!cfg.url || !cfg.key) return;
    try {
      // supabase-js がブラウザに保存しているログイン情報（sb-<プロジェクト>-auth-token）
      const ref = new URL(cfg.url).hostname.split('.')[0];
      const saved = JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) || 'null');
      if (!saved || !saved.access_token || (saved.expires_at && saved.expires_at * 1000 < Date.now())) return;
      const res = await fetch(`${cfg.url}/rest/v1/market_notes?select=id&page=eq.${page}`, {
        method: 'HEAD',
        headers: { apikey: cfg.key, Authorization: `Bearer ${saved.access_token}`, Prefer: 'count=exact' },
      });
      const n = Number((res.headers.get('content-range') || '').split('/')[1]);
      if (res.ok && n > 0) target.textContent = ` ${n}`;
    } catch { /* 件数が出せなくてもボタンは使える */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
})();
