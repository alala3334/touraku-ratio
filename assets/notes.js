// メモページ（memo.html）。文章と画像・PDF を Supabase に保存し、ログインした本人だけが読み書きできる。
// メモはタブごと（騰落レシオ・乖離率など）に分かれ、上の切り替えで絞り込める。
// 接続先は assets/notes-config.js。テーブルとファイルの置き場所は supabase/notes.sql で作る。
(() => {
  const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const BUCKET = 'market-notes';
  const MAX_SIDE = 1800;          // 画像は長い辺をこの大きさまで縮める
  const KEEP_BYTES = 800e3;       // これより小さくて縮める必要もない画像はそのまま保存する
  const PDF_MAX_BYTES = 20e6;     // PDF は縮められないので、この大きさまで
  const PAGES = window.NOTE_PAGES;
  const label = key => (PAGES.find(p => p[0] === key) || [key, key])[1];

  const params = new URLSearchParams(location.search);
  let filter = PAGES.some(p => p[0] === params.get('page')) ? params.get('page') : 'all';
  let sb, user, notes = [], urls = new Map(), editing = null, reloadTimer;
  const root = document.getElementById('notes');

  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k);
    return e;
  };

  // 文章中の URL だけをリンクにする（それ以外は文字のまま入れるので、HTML として解釈されない）
  function linkify(text) {
    const frag = document.createDocumentFragment();
    const re = /https?:\/\/[^\s<>"'）」]+/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      frag.append(text.slice(last, m.index), el('a', { href: m[0], target: '_blank', rel: 'noopener' }, m[0]));
      last = m.index + m[0].length;
    }
    frag.append(text.slice(last));
    return frag;
  }

  const stamp = iso => {
    const d = new Date(iso), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  // 添付の記録。以前の形（パスの文字列だけ）も画像として扱う
  const asFile = a => typeof a === 'string' ? { path: a, kind: 'image' } : a;
  const filePaths = a => [a.path, a.thumb].filter(Boolean);

  function setStatus(text, isError) {
    const s = root.querySelector('.notes-status');
    if (s) { s.textContent = text || ''; s.classList.toggle('error', !!isError); }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = () => reject(new Error(src + ' を読み込めませんでした'));
      document.head.append(s);
    });
  }

  // ---- ログイン ----
  function renderLogin() {
    const email = el('input', { type: 'email', placeholder: 'メールアドレス', autocomplete: 'username', required: true });
    const pass = el('input', { type: 'password', placeholder: 'パスワード', autocomplete: 'current-password', required: true });
    const btn = el('button', { type: 'submit', class: 'primary' }, 'ログイン');
    const form = el('form', { class: 'notes-login', onsubmit: async e => {
      e.preventDefault();
      btn.disabled = true; setStatus('ログイン中…');
      const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
      btn.disabled = false;
      if (error) setStatus('ログインできませんでした: ' + error.message, true);
    } }, email, pass, btn);
    root.replaceChildren(el('section', { class: 'card notes' },
      el('p', { class: 'note' }, 'メモを見る・書くには、保有株管理アプリと同じメールアドレスとパスワードでログインしてください。'), form, el('p', { class: 'notes-status' })));
  }

  // ---- ファイルの保存 ----
  async function toJpeg(source, w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // 透明な部分は白にする
    ctx.drawImage(source, 0, 0, w, h);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
  }

  async function shrinkImage(file) {
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { return { blob: file, ext: (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg') }; }
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= KEEP_BYTES && /^image\/(jpeg|png|webp)$/.test(file.type)) {
      bmp.close();
      return { blob: file, ext: file.type.split('/')[1].replace('jpeg', 'jpg') };
    }
    const blob = await toJpeg(bmp, Math.round(bmp.width * scale), Math.round(bmp.height * scale));
    bmp.close();
    return { blob, ext: 'jpg' };
  }

  // PDF の1ページ目を画像にする（一覧で画像のように見せるため）。ページ数も返す
  async function pdfCover(file) {
    if (!window.pdfjsLib) {
      await loadScript(PDFJS);
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    }
    const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    try {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(3, 1000 / base.width) });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      return { blob: await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85)), pages: doc.numPages };
    } finally { doc.destroy(); }
  }

  const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');

  async function put(path, blob, type) {
    const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false });
    if (error) throw new Error('ファイルを保存できませんでした: ' + error.message);
  }

  async function upload(files) {
    const out = [];
    for (const f of files) {
      const id = `${user.id}/${crypto.randomUUID()}`;
      if (isPdf(f)) {
        if (f.size > PDF_MAX_BYTES) throw new Error(`${f.name} は大きすぎます（20MB まで）`);
        setStatus(`${f.name} の1ページ目を画像にしています…`);
        let cover = null;
        try { cover = await pdfCover(f); } catch { /* 読めない PDF でも保存はする（表紙なし） */ }
        await put(`${id}.pdf`, f, 'application/pdf');
        const rec = { kind: 'pdf', path: `${id}.pdf`, name: f.name || 'document.pdf', size: f.size };
        if (cover) { await put(`${id}-cover.jpg`, cover.blob, 'image/jpeg'); rec.thumb = `${id}-cover.jpg`; rec.pages = cover.pages; }
        out.push(rec);
      } else {
        const { blob, ext } = await shrinkImage(f);
        await put(`${id}.${ext}`, blob, blob.type || f.type);
        out.push({ kind: 'image', path: `${id}.${ext}` });
      }
    }
    return out;
  }

  async function signUrls(paths) {
    const need = [...new Set(paths)].filter(p => !urls.has(p));
    if (!need.length) return;
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(need, 60 * 60 * 24);
    if (error) throw error;
    for (const d of data) if (d.signedUrl) urls.set(d.path, d.signedUrl);
  }

  function openImage(src) {
    const ov = el('div', { class: 'notes-viewer', onclick: () => ov.remove() }, el('img', { src, alt: '' }));
    document.body.append(ov);
  }

  // 保存済みの添付1つ分の見た目。画像はタップで拡大、PDF はタップで全体を開く
  function fileView(a, onRemove) {
    const u = urls.get(a.path), t = a.thumb ? urls.get(a.thumb) : null;
    const x = onRemove ? el('button', { type: 'button', class: 'x', title: '外す', onclick: e => { e.stopPropagation(); onRemove(); } }, '×') : null;
    if (a.kind === 'pdf') {
      return el('div', { class: 'thumb pdf', role: 'button', tabindex: 0, title: a.name, onclick: () => !onRemove && u && window.open(u, '_blank', 'noopener') },
        t ? el('img', { src: t, alt: '', loading: 'lazy' }) : el('div', { class: 'pdf-blank' }, 'PDF'),
        el('div', { class: 'cap' }, el('span', { class: 'tag' }, 'PDF'), a.pages ? `${a.pages}ページ` : '', el('span', { class: 'name' }, a.name)), x);
    }
    return el('div', { class: 'thumb', role: 'button', tabindex: 0, onclick: () => !onRemove && u && openImage(u) }, u ? el('img', { src: u, alt: '', loading: 'lazy' }) : '…', x);
  }

  // 新しく足すファイル（まだ保存していない）。貼り付け・ドラッグ・ボタンから追加し、× で外せる
  function picker(onChange) {
    const files = [];
    const list = el('div', { class: 'notes-thumbs' });
    const input = el('input', { type: 'file', accept: 'image/*,application/pdf,.pdf', multiple: true, hidden: true, onchange: () => { add([...input.files]); input.value = ''; } });
    const button = el('button', { type: 'button', onclick: () => input.click() }, '📎 画像・PDF を追加');
    function add(fs) {
      for (const f of fs) {
        if (!f.type.startsWith('image/') && !isPdf(f)) continue;
        files.push(f);
        const remove = () => { files.splice(files.indexOf(f), 1); t.remove(); onChange(); };
        let t;
        if (isPdf(f)) {
          t = el('div', { class: 'thumb pdf' }, el('div', { class: 'pdf-blank' }, 'PDF'),
            el('div', { class: 'cap' }, el('span', { class: 'tag' }, 'PDF'), el('span', { class: 'name' }, f.name)),
            el('button', { type: 'button', class: 'x', title: '外す', onclick: remove }, '×'));
        } else {
          const u = URL.createObjectURL(f);
          t = el('div', { class: 'thumb' }, el('img', { src: u, alt: '' }), el('button', { type: 'button', class: 'x', title: '外す', onclick: () => { URL.revokeObjectURL(u); remove(); } }, '×'));
        }
        list.append(t);
      }
      onChange();
    }
    const fromEvent = e => {
      const dt = e.clipboardData || e.dataTransfer;
      const fs = dt ? [...dt.files].filter(f => f.type.startsWith('image/') || isPdf(f)) : [];
      if (fs.length) { e.preventDefault(); add(fs); }
    };
    const clear = () => { files.length = 0; list.replaceChildren(); onChange(); };
    return { files, list, input, button, fromEvent, clear };
  }

  function textArea(value, onInput) {
    const ta = el('textarea', { rows: 4, placeholder: '気づいたこと・考えたことをメモ（画像や PDF は貼り付け・ドラッグ・「画像・PDF を追加」で付けられます）' });
    ta.value = value || '';
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 520) + 'px'; };
    ta.addEventListener('input', () => { fit(); onInput(); });
    requestAnimationFrame(fit);
    return ta;
  }

  function dropZone(box, pick) {
    box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('drag'); });
    box.addEventListener('dragleave', () => box.classList.remove('drag'));
    box.addEventListener('drop', e => { box.classList.remove('drag'); pick.fromEvent(e); });
  }

  // ---- 画面 ----
  function renderMain() {
    const chips = el('div', { class: 'notes-filter', role: 'group', 'aria-label': 'タブで絞り込み' },
      [['all', 'すべて'], ...PAGES].map(([k, l]) => el('button', { type: 'button', 'data-k': k, 'aria-pressed': String(k === filter), onclick: () => setFilter(k) }, l, el('span', { class: 'n' }))));

    const save = el('button', { type: 'button', class: 'primary', disabled: true }, '保存');
    const ta = textArea('', () => update());
    const pick = picker(() => update());
    const target = el('select', { 'aria-label': 'メモのタブ' }, PAGES.map(([k, l]) => el('option', { value: k }, l)));
    target.value = filter === 'all' ? 'general' : filter;
    const update = () => { save.disabled = !ta.value.trim() && !pick.files.length; };
    ta.addEventListener('paste', pick.fromEvent);
    const box = el('div', { class: 'notes-compose' },
      el('label', { class: 'notes-target' }, 'タブ ', target), ta, pick.list,
      el('div', { class: 'notes-actions' }, pick.button, pick.input, save));
    dropZone(box, pick);
    const submit = async () => {
      if (save.disabled) return;
      save.disabled = true; setStatus('保存中…');
      try {
        const files = await upload(pick.files);
        const { error } = await sb.from('market_notes').insert({ page: target.value, body: ta.value.trim(), images: files });
        if (error) throw error;
        ta.value = ''; ta.dispatchEvent(new Event('input')); pick.clear();
        setStatus('');
        await reload();
      } catch (e) { setStatus('保存できませんでした: ' + e.message, true); update(); }
    };
    save.addEventListener('click', submit);
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); });

    root.replaceChildren(
      chips,
      el('section', { class: 'card notes' },
        el('div', { class: 'row-head' }, el('h2', {}, '新しいメモ'),
          el('span', { class: 'notes-user' }, user.email || '', ' · ', el('a', { href: '#', onclick: e => { e.preventDefault(); sb.auth.signOut(); } }, 'ログアウト'))),
        box, el('p', { class: 'notes-status' })),
      el('section', { class: 'card notes' }, el('div', { class: 'row-head' }, el('h2', { class: 'list-title' })), el('div', { class: 'notes-list' })));
    root._target = target;
    renderList();
  }

  function setFilter(k) {
    filter = k;
    const u = new URL(location.href);
    if (k === 'all') u.searchParams.delete('page'); else u.searchParams.set('page', k);
    history.replaceState(null, '', u);
    root.querySelectorAll('.notes-filter button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === k)));
    if (root._target) root._target.value = k === 'all' ? root._target.value : k;
    renderList();
  }

  function renderList() {
    const list = root.querySelector('.notes-list');
    if (!list) return;
    const counts = {};
    for (const n of notes) counts[n.page] = (counts[n.page] || 0) + 1;
    root.querySelectorAll('.notes-filter button').forEach(b => {
      const c = b.dataset.k === 'all' ? notes.length : counts[b.dataset.k] || 0;
      b.querySelector('.n').textContent = c ? ` ${c}` : '';
    });
    const shown = filter === 'all' ? notes : notes.filter(n => n.page === filter);
    root.querySelector('.list-title').textContent = `${filter === 'all' ? 'すべてのメモ' : label(filter) + ' のメモ'}（${shown.length}件）`;
    if (!shown.length) { list.replaceChildren(el('p', { class: 'note' }, 'メモはまだありません。')); return; }
    list.replaceChildren(...shown.map(n => n.id === editing ? editView(n) : noteView(n)));
  }

  function noteView(n) {
    const files = (n.images || []).map(asFile);
    return el('article', { class: 'note-item' },
      el('div', { class: 'note-meta' },
        el('a', { class: 'note-tab', href: n.page === 'general' ? '#' : (n.page === 'index' ? './' : n.page + '.html'), onclick: e => { if (n.page === 'general') { e.preventDefault(); setFilter('general'); } } }, label(n.page)),
        stamp(n.created_at), n.updated_at && new Date(n.updated_at) - new Date(n.created_at) > 60e3 ? `（${stamp(n.updated_at)} に編集）` : '',
        el('span', { class: 'note-buttons' },
          el('button', { type: 'button', onclick: () => { editing = n.id; renderList(); } }, '編集'),
          el('button', { type: 'button', onclick: () => remove(n) }, '削除'))),
      n.body ? el('div', { class: 'note-body' }, linkify(n.body)) : null,
      files.length ? el('div', { class: 'notes-thumbs' }, files.map(a => fileView(a))) : null);
  }

  function editView(n) {
    const before = (n.images || []).map(asFile);
    const keep = [...before];
    const save = el('button', { type: 'button', class: 'primary' }, '保存');
    const ta = textArea(n.body, () => {});
    const pick = picker(() => {});
    const target = el('select', { 'aria-label': 'メモのタブ' }, PAGES.map(([k, l]) => el('option', { value: k }, l)));
    target.value = n.page;
    ta.addEventListener('paste', pick.fromEvent);
    const kept = el('div', { class: 'notes-thumbs' });
    const drawKept = () => kept.replaceChildren(...keep.map(a => fileView(a, () => { keep.splice(keep.indexOf(a), 1); drawKept(); })));
    drawKept();
    save.addEventListener('click', async () => {
      if (!ta.value.trim() && !keep.length && !pick.files.length) { remove(n); return; }
      save.disabled = true; setStatus('保存中…');
      try {
        const added = await upload(pick.files);
        const { error } = await sb.from('market_notes').update({ page: target.value, body: ta.value.trim(), images: [...keep, ...added] }).eq('id', n.id);
        if (error) throw error;
        const removed = before.filter(a => !keep.includes(a)).flatMap(filePaths);
        if (removed.length) await sb.storage.from(BUCKET).remove(removed);
        editing = null; setStatus('');
        await reload();
      } catch (e) { setStatus('保存できませんでした: ' + e.message, true); save.disabled = false; }
    });
    const box = el('div', { class: 'notes-compose' }, el('label', { class: 'notes-target' }, 'タブ ', target), ta, kept, pick.list,
      el('div', { class: 'notes-actions' }, pick.button, pick.input,
        el('button', { type: 'button', onclick: () => { editing = null; renderList(); } }, 'キャンセル'), save));
    dropZone(box, pick);
    return el('article', { class: 'note-item editing' }, el('div', { class: 'note-meta' }, stamp(n.created_at), ' のメモを編集中'), box);
  }

  async function remove(n) {
    if (!confirm(`${stamp(n.created_at)} のメモを削除しますか？（画像・PDF も消えます）`)) return;
    setStatus('削除中…');
    const { error } = await sb.from('market_notes').delete().eq('id', n.id);
    if (error) { setStatus('削除できませんでした: ' + error.message, true); return; }
    const paths = (n.images || []).map(asFile).flatMap(filePaths);
    if (paths.length) await sb.storage.from(BUCKET).remove(paths);
    if (editing === n.id) editing = null;
    setStatus('');
    await reload();
  }

  async function reload() {
    const { data, error } = await sb.from('market_notes').select('*').order('created_at', { ascending: false }).limit(500);
    if (error) {
      const missing = /market_notes|relation|schema cache/i.test(error.message);
      setStatus(missing ? 'メモ用のテーブルがまだありません。supabase/notes.sql を Supabase の SQL Editor で実行してください。' : 'メモを読み込めませんでした: ' + error.message, true);
      return;
    }
    notes = data;
    // 一覧に出すのは画像と PDF の表紙だけなので、それと PDF 本体（開くとき用）の URL を用意する
    try { await signUrls(notes.flatMap(n => (n.images || []).map(asFile).flatMap(filePaths))); } catch (e) { setStatus('画像を読み込めませんでした: ' + e.message, true); }
    renderList();
  }

  // 別の端末で書いたメモを反映する（編集中は書きかけを消さないよう、終わってから反映）
  function subscribe() {
    sb.channel('market_notes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'market_notes' }, () => {
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => { if (!editing) reload(); }, 300);
      })
      .subscribe();
  }

  async function start() {
    const cfg = window.NOTES_CONFIG || {};
    if (!cfg.url || !cfg.key) {
      root.replaceChildren(el('section', { class: 'card notes' }, el('p', { class: 'note' }, 'メモ機能の準備中です（assets/notes-config.js に Supabase の接続先がまだ入っていません）。')));
      return;
    }
    root.replaceChildren(el('p', { class: 'note' }, '読み込み中…'));
    try { await loadScript(SUPABASE_JS); } catch { root.replaceChildren(el('p', { class: 'note' }, 'メモ機能を読み込めませんでした。通信状況を確かめて、ページを開き直してください。')); return; }
    sb = window.supabase.createClient(cfg.url, cfg.key);
    let subscribed = false;
    const onSession = async session => {
      const next = session ? session.user : null;
      if ((next && next.id) === (user && user.id) && root.querySelector('.notes-list, .notes-login')) return;
      user = next;
      if (!user) { notes = []; renderLogin(); return; }
      renderMain();
      await reload();
      if (!subscribed) { subscribed = true; subscribe(); }
    };
    sb.auth.onAuthStateChange((_e, session) => { setTimeout(() => onSession(session), 0); });
    const { data } = await sb.auth.getSession();
    await onSession(data.session);
  }

  start();
})();
