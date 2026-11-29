// 各タブのメモ（文章と画像）。Supabase に保存し、ログインした本人だけが読み書きできる。
// 接続先は assets/notes-config.js。テーブルと画像の置き場所は supabase/notes.sql で作る。
(() => {
  const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
  const BUCKET = 'market-notes';
  const MAX_SIDE = 1800;      // 画像は長い辺をこの大きさまで縮める
  const KEEP_BYTES = 800e3;   // これより小さくて縮める必要もない画像はそのまま保存する
  const PAGE = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/, '') || 'index';

  let sb, user, notes = [], urls = new Map(), editing = null, reloadTimer;
  const card = document.createElement('section');
  card.className = 'card notes';
  card.id = 'notes';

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

  function mount() {
    // チャートの下（ページで最初のカードの次）に置く
    const first = document.querySelector('main section.card');
    if (first) first.after(card); else document.querySelector('main').append(card);
  }

  function head(extra) {
    return el('div', { class: 'row-head' }, el('h2', {}, 'メモ', extra || null),
      user ? el('span', { class: 'notes-user' }, user.email || '', ' · ', el('a', { href: '#', onclick: e => { e.preventDefault(); sb.auth.signOut(); } }, 'ログアウト')) : null);
  }

  function setStatus(text, isError) {
    const s = card.querySelector('.notes-status');
    if (s) { s.textContent = text || ''; s.classList.toggle('error', !!isError); }
  }

  // ---- ログイン ----
  function renderLogin(message) {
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
    card.replaceChildren(head(), el('p', { class: 'note' }, message || 'メモを書くには、保有株管理アプリと同じメールアドレスとパスワードでログインしてください。'), form, el('p', { class: 'notes-status' }));
  }

  // ---- 画像 ----
  async function shrink(file) {
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { return { blob: file, ext: (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg') }; }
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= KEEP_BYTES && /^image\/(jpeg|png|webp)$/.test(file.type)) {
      bmp.close();
      return { blob: file, ext: file.type.split('/')[1].replace('jpeg', 'jpg') };
    }
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); // 透明な部分は白にする
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    return { blob, ext: 'jpg' };
  }

  async function upload(files) {
    const paths = [];
    for (const f of files) {
      const { blob, ext } = await shrink(f);
      const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
      const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || f.type, upsert: false });
      if (error) throw new Error('画像を保存できませんでした: ' + error.message);
      paths.push(path);
    }
    return paths;
  }

  async function signUrls(paths) {
    const need = paths.filter(p => !urls.has(p));
    if (!need.length) return;
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(need, 60 * 60 * 24);
    if (error) throw error;
    for (const d of data) if (d.signedUrl) urls.set(d.path, d.signedUrl);
  }

  function openImage(src) {
    const ov = el('div', { class: 'notes-viewer', onclick: () => ov.remove() }, el('img', { src, alt: '' }));
    document.body.append(ov);
  }

  // 新しく足す画像（まだ保存していない）。貼り付け・ドラッグ・ボタンから追加し、× で外せる
  function imagePicker(onChange) {
    const files = [];
    const list = el('div', { class: 'notes-thumbs' });
    const input = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { add([...input.files]); input.value = ''; } });
    const button = el('button', { type: 'button', onclick: () => input.click() }, '📷 画像を追加');
    function add(fs) {
      for (const f of fs) {
        if (!f.type.startsWith('image/')) continue;
        files.push(f);
        const u = URL.createObjectURL(f);
        const t = el('div', { class: 'thumb' }, el('img', { src: u, alt: '' }),
          el('button', { type: 'button', class: 'x', title: '外す', onclick: () => { files.splice(files.indexOf(f), 1); URL.revokeObjectURL(u); t.remove(); onChange(); } }, '×'));
        list.append(t);
      }
      onChange();
    }
    const fromEvent = e => {
      const dt = e.clipboardData || e.dataTransfer;
      const fs = dt ? [...dt.files].filter(f => f.type.startsWith('image/')) : [];
      if (fs.length) { e.preventDefault(); add(fs); }
    };
    const clear = () => { files.length = 0; list.replaceChildren(); onChange(); };
    return { files, list, input, button, fromEvent, clear };
  }

  // 文章を書く欄（新規・編集で共通）。画像の貼り付けとドラッグも受け付ける
  function textArea(value, onInput) {
    const ta = el('textarea', { rows: 3, placeholder: 'この時点で気づいたこと・考えたことをメモ（画像は貼り付け・ドラッグ・「画像を追加」で付けられます）' });
    ta.value = value || '';
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 480) + 'px'; };
    ta.addEventListener('input', () => { fit(); onInput(); });
    requestAnimationFrame(fit);
    return ta;
  }

  // ---- 一覧と書き込み ----
  function renderMain() {
    const save = el('button', { type: 'button', class: 'primary', disabled: true }, '保存');
    const ta = textArea('', () => update());
    const pick = imagePicker(() => update());
    const update = () => { save.disabled = !ta.value.trim() && !pick.files.length; };
    ta.addEventListener('paste', pick.fromEvent);
    const box = el('div', { class: 'notes-compose' }, ta, pick.list, el('div', { class: 'notes-actions' }, pick.button, pick.input, save));
    box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('drag'); });
    box.addEventListener('dragleave', () => box.classList.remove('drag'));
    box.addEventListener('drop', e => { box.classList.remove('drag'); pick.fromEvent(e); });
    const submit = async () => {
      if (save.disabled) return;
      save.disabled = true; setStatus('保存中…');
      try {
        const images = await upload(pick.files);
        const { error } = await sb.from('market_notes').insert({ page: PAGE, body: ta.value.trim(), images });
        if (error) throw error;
        ta.value = ''; ta.dispatchEvent(new Event('input')); pick.clear();
        setStatus('');
        await reload();
      } catch (e) { setStatus('保存できませんでした: ' + e.message, true); update(); }
    };
    save.addEventListener('click', submit);
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); });
    card.replaceChildren(head(el('span', { class: 'notes-count' })), box, el('p', { class: 'notes-status' }), el('div', { class: 'notes-list' }));
    renderList();
  }

  function renderList() {
    const list = card.querySelector('.notes-list');
    if (!list) return;
    const count = card.querySelector('.notes-count');
    if (count) count.textContent = notes.length ? `（${notes.length}件）` : '';
    if (!notes.length) { list.replaceChildren(el('p', { class: 'note' }, 'このタブのメモはまだありません。')); return; }
    list.replaceChildren(...notes.map(n => n.id === editing ? editView(n) : noteView(n)));
  }

  function images(paths) {
    if (!paths.length) return null;
    return el('div', { class: 'notes-thumbs' }, paths.map(p => {
      const u = urls.get(p);
      return el('button', { type: 'button', class: 'thumb', onclick: () => u && openImage(u) }, u ? el('img', { src: u, alt: '', loading: 'lazy' }) : '…');
    }));
  }

  function noteView(n) {
    return el('article', { class: 'note-item' },
      el('div', { class: 'note-meta' }, stamp(n.created_at), n.updated_at && new Date(n.updated_at) - new Date(n.created_at) > 60e3 ? `（${stamp(n.updated_at)} に編集）` : '',
        el('span', { class: 'note-buttons' },
          el('button', { type: 'button', onclick: () => { editing = n.id; renderList(); } }, '編集'),
          el('button', { type: 'button', onclick: () => remove(n) }, '削除'))),
      n.body ? el('div', { class: 'note-body' }, linkify(n.body)) : null,
      images(n.images || []));
  }

  function editView(n) {
    const before = [...(n.images || [])];
    const keep = [...before];
    const save = el('button', { type: 'button', class: 'primary' }, '保存');
    const ta = textArea(n.body, () => {});
    const pick = imagePicker(() => {});
    ta.addEventListener('paste', pick.fromEvent);
    const kept = el('div', { class: 'notes-thumbs' }, keep.map(p => {
      const t = el('div', { class: 'thumb' }, el('img', { src: urls.get(p) || '', alt: '' }),
        el('button', { type: 'button', class: 'x', title: '外す', onclick: () => { keep.splice(keep.indexOf(p), 1); t.remove(); } }, '×'));
      return t;
    }));
    save.addEventListener('click', async () => {
      if (!ta.value.trim() && !keep.length && !pick.files.length) { remove(n); return; }
      save.disabled = true; setStatus('保存中…');
      try {
        const added = await upload(pick.files);
        const { error } = await sb.from('market_notes').update({ body: ta.value.trim(), images: [...keep, ...added] }).eq('id', n.id);
        if (error) throw error;
        const removed = before.filter(p => !keep.includes(p));
        if (removed.length) await sb.storage.from(BUCKET).remove(removed);
        editing = null; setStatus('');
        await reload();
      } catch (e) { setStatus('保存できませんでした: ' + e.message, true); save.disabled = false; }
    });
    return el('article', { class: 'note-item editing' },
      el('div', { class: 'note-meta' }, stamp(n.created_at), ' を編集中'),
      el('div', { class: 'notes-compose' }, ta, kept, pick.list,
        el('div', { class: 'notes-actions' }, pick.button, pick.input,
          el('button', { type: 'button', onclick: () => { editing = null; renderList(); } }, 'キャンセル'), save)));
  }

  async function remove(n) {
    if (!confirm(`${stamp(n.created_at)} のメモを削除しますか？（画像も消えます）`)) return;
    setStatus('削除中…');
    const { error } = await sb.from('market_notes').delete().eq('id', n.id);
    if (error) { setStatus('削除できませんでした: ' + error.message, true); return; }
    if (n.images && n.images.length) await sb.storage.from(BUCKET).remove(n.images);
    if (editing === n.id) editing = null;
    setStatus('');
    await reload();
  }

  async function reload() {
    const { data, error } = await sb.from('market_notes').select('*').eq('page', PAGE).order('created_at', { ascending: false }).limit(200);
    if (error) {
      const missing = /market_notes|relation|schema cache/i.test(error.message);
      setStatus(missing ? 'メモ用のテーブルがまだありません。supabase/notes.sql を Supabase の SQL Editor で実行してください。' : 'メモを読み込めませんでした: ' + error.message, true);
      return;
    }
    notes = data;
    try { await signUrls(notes.flatMap(n => n.images || [])); } catch (e) { setStatus('画像を読み込めませんでした: ' + e.message, true); }
    renderList();
  }

  // 別の端末で書いたメモを反映する（編集中は書きかけを消さないよう、終わってから反映）
  function subscribe() {
    sb.channel('market_notes_' + PAGE)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'market_notes', filter: `page=eq.${PAGE}` }, () => {
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => { if (!editing) reload(); }, 300);
      })
      .subscribe();
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('読み込みに失敗しました'));
      document.head.append(s);
    });
  }

  async function start() {
    mount();
    const cfg = window.NOTES_CONFIG || {};
    if (!cfg.url || !cfg.key) {
      card.replaceChildren(head(), el('p', { class: 'note' }, 'メモ機能の準備中です（assets/notes-config.js に Supabase の接続先がまだ入っていません）。'));
      return;
    }
    card.replaceChildren(head(), el('p', { class: 'note' }, '読み込み中…'));
    try { await loadScript(SUPABASE_JS); } catch (e) { card.replaceChildren(head(), el('p', { class: 'note' }, 'メモ機能を読み込めませんでした。通信状況を確かめて、ページを開き直してください。')); return; }
    sb = window.supabase.createClient(cfg.url, cfg.key);
    let subscribed = false;
    const onSession = async session => {
      const next = session ? session.user : null;
      if ((next && next.id) === (user && user.id) && card.querySelector('.notes-list, .notes-login')) return;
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

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
