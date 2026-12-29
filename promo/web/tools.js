// MD Studio web: document tools shared by the editor.
(() => {
  const $ = id => document.getElementById(id);
  const editor = window.mdsEditor, drive = window.mdsDriveApi;
  if (!editor || !drive) return;

  const paths = {
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    ai: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9zM5 2l.7 1.8L7.5 4.5l-1.8.7L5 7l-.7-1.8-1.8-.7 1.8-.7z"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    history: '<path d="M3 11a9 9 0 1 1 2.5 7M3 5v6h6M12 7v5l3 2"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    install: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    print: '<path d="M6 9V3h12v6M6 17H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M6 14h12v7H6z"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>'
  };
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function icon(name) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = paths[name] || '';
    return s;
  }
  function button(label, action, opts = {}) {
    const b = el('button', 'wb ' + (opts.icon ? 'drive-icon ' : '') + (opts.cls || (opts.icon ? '' : 'drive-action')));
    b.type = 'button';
    if (opts.id) b.id = opts.id;
    if (opts.icon) {
      b.append(icon(opts.icon)); b.title = label; b.setAttribute('aria-label', label);
    } else {
      if (opts.leading) b.append(icon(opts.leading));
      b.append(el('span', '', label));
      if (opts.title) b.title = opts.title;
    }
    if (action) b.addEventListener('click', action);
    return b;
  }
  function dialog(id, title, wide = false) {
    const d = el('dialog', 'drive-dialog mds-dialog' + (wide ? ' mds-wide' : ''));
    d.id = id;
    const head = el('div', 'drive-heading');
    const h = el('h2', '', title); h.id = id + '-title';
    d.setAttribute('aria-labelledby', h.id);
    head.append(h, button('닫기', () => d.close(), { icon: 'close' }));
    d.append(head);
    document.body.append(d);
    return d;
  }
  function show(d) {
    drive.closePanel();
    for (const other of document.querySelectorAll('dialog.mds-dialog[open]')) if (other !== d) other.close();
    if (!d.open) d.showModal();
  }
  const toast = el('div', 'mds-toast');
  toast.id = 'mds-toast'; toast.setAttribute('role', 'status'); toast.hidden = true;
  document.body.append(toast);
  let toastTimer;
  function notify(text, error = false) {
    clearTimeout(toastTimer);
    toast.textContent = text; toast.hidden = !text;
    toast.dataset.error = error ? '1' : '0';
    toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 9000 : 4000);
  }
  const fail = e => notify(e?.message || '작업을 처리하지 못했습니다.', true);
  const enc = encodeURIComponent;
  const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(id);
  function q(s) { return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }
  async function json(path, options, ref) {
    const r = await drive.request(path, options || {}, ref || null);
    if (r.status === 204) return null;
    return r.json();
  }
  async function list(query, fields = 'id,name,mimeType,parents,resourceKey,modifiedTime', maxPages = 10) {
    const all = []; let pageToken = '';
    for (let i = 0; i < maxPages; i++) {
      const params = new URLSearchParams({
        q: query, spaces: 'drive', pageSize: '100', supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true', orderBy: 'folder,name',
        fields: 'nextPageToken,files(' + fields + ')'
      });
      if (pageToken) params.set('pageToken', pageToken);
      const data = await json('files?' + params.toString());
      all.push(...(data.files || []));
      pageToken = data.nextPageToken || '';
      if (!pageToken) break;
    }
    return all;
  }
  function sameAccount(cur) {
    const u = drive.account();
    if (!cur || !drive.same(cur.ref)) throw Error('현재 문서가 변경되었습니다. 다시 시도하세요.');
    if (!u) throw Error('먼저 Google 로그인을 해 주세요.');
    if (cur.account?.permissionId && u.permissionId && cur.account.permissionId !== u.permissionId)
      throw Error('이 문서를 연 Google 계정과 현재 계정이 다릅니다.');
  }
  function requireDoc() {
    if (!drive.signedIn()) { drive.requireLogin(); return null; }
    const c = drive.current();
    if (!c) { notify('Google Drive 문서를 열거나 새 문서를 Drive에 저장한 뒤 사용하세요.'); return null; }
    return c;
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch {
      const t = el('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
      const host = document.querySelector('dialog[open]') || document.body;
      host.append(t); t.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch {}
      t.remove(); return ok;
    }
  }

  // Line diff with a bounded fallback for very large documents.
  function diff(aText, bText) {
    const a = aText === '' ? [] : aText.split('\n');
    const b = bText === '' ? [] : bText.split('\n');
    let pre = 0;
    while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
    let suf = 0;
    while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
    const out = [];
    for (let i = 0; i < pre; i++) out.push({ type: 'same', text: a[i] });
    const x = a.slice(pre, a.length - suf), y = b.slice(pre, b.length - suf);
    if (x.length && y.length && (x.length + 1) * (y.length + 1) <= 1000000) {
      const w = y.length + 1;
      const dp = new Uint32Array((x.length + 1) * w);
      for (let i = x.length - 1; i >= 0; i--)
        for (let j = y.length - 1; j >= 0; j--)
          dp[i * w + j] = x[i] === y[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      let i = 0, j = 0;
      while (i < x.length && j < y.length) {
        if (x[i] === y[j]) { out.push({ type: 'same', text: x[i] }); i++; j++; }
        else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) out.push({ type: 'del', text: x[i++] });
        else out.push({ type: 'add', text: y[j++] });
      }
      while (i < x.length) out.push({ type: 'del', text: x[i++] });
      while (j < y.length) out.push({ type: 'add', text: y[j++] });
    } else {
      for (const t of x) out.push({ type: 'del', text: t });
      for (const t of y) out.push({ type: 'add', text: t });
    }
    for (let i = a.length - suf; i < a.length; i++) out.push({ type: 'same', text: a[i] });
    return out;
  }
  function renderDiff(box, before, after, mode = 'inline', labels = ['현재 내용', '변경 내용']) {
    box.replaceChildren();
    const ops = diff(before, after);
    const line = op => {
      const d = el('div', 'mds-diff-line ' + (op ? op.type : 'empty'));
      if (op) {
        d.append(el('span', 'mds-diff-sign', op.type === 'add' ? '+' : op.type === 'del' ? '−' : ' '));
        d.append(el('span', 'mds-diff-text', op.text || ' '));
      }
      return d;
    };
    if (mode !== 'split') {
      const wrap = el('div', 'mds-diff');
      for (const op of ops) wrap.append(line(op));
      box.append(wrap); return;
    }
    const grid = el('div', 'mds-diff-split');
    grid.append(el('strong', 'mds-diff-head', labels[0]), el('strong', 'mds-diff-head', labels[1]));
    for (let i = 0; i < ops.length;) {
      if (ops[i].type === 'same') {
        grid.append(line(ops[i]), line(ops[i])); i++; continue;
      }
      const dels = [], adds = [];
      while (i < ops.length && ops[i].type !== 'same') {
        (ops[i].type === 'del' ? dels : adds).push(ops[i]); i++;
      }
      for (let k = 0; k < Math.max(dels.length, adds.length); k++)
        grid.append(line(dels[k]), line(adds[k]));
    }
    box.append(grid);
  }

  window.mdsTools = { $, editor, drive, el, icon, button, dialog, show, notify, fail, enc, validId, q, json, list, sameAccount, requireDoc, copy, diff, renderDiff };
})();
