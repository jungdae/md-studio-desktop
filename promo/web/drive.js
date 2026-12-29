// MD Studio web: optional Google Drive integration. Static, browser-only.
(() => {
  const $ = id => document.getElementById(id);
  const editor = window.mdsEditor;
  if (!editor) return;
  const cfg = window.MDS_GOOGLE_CONFIG || {};
  const clientId = String(cfg.clientId || '').trim();
  const apiKey = String(cfg.apiKey || '').trim();
  const appId = String(cfg.appId || '').trim() || (clientId.match(/^(\d+)-/) || [])[1] || '';
  const configured = !!(clientId && apiKey);
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const API = 'https://www.googleapis.com/drive/v3/';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const FIELDS = 'id,name,mimeType,modifiedTime,version,md5Checksum,headRevisionId,trashed,size,capabilities(canEdit,canDownload,canRename)';
  const RECENT = 'mdstudio-web:drive:recent';
  const LINK = 'mdstudio-web:drive:link';
  const MAX = 5 * 1024 * 1024;
  const FOLDER = 'application/vnd.google-apps.folder';

  let token = '', expires = 0, user = null;
  let authPromise = null, tokenClient = null;
  let needsReconnect = false, authEpoch = 0;
  let link = null, internal = false, busy = false, creating = false, signingOut = false;
  const detachedPending = new Set();
  const scripts = new Map();
  let pickerPromise = null, activePicker = null;
  let folder = null;
  const DRAFT_LINK = 'mdstudio-web:drive:new';
  const LAUNCH = 'mdstudio-web:drive:launch';
  let draft = null; // A new blank Drive document, created on its first save.
  let launch = null;
  let renameTarget = null, renaming = false;

  const panel = $('drive-panel');
  const dirty = b => !!b && !b.readOnly && b.content !== b.saved;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function loadScript(src) {
    if (scripts.has(src)) return scripts.get(src);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = resolve;
      s.onerror = () => { s.remove(); scripts.delete(src); reject(Error('Google 연결 스크립트를 불러오지 못했습니다. 네트워크를 확인해 주세요.')); };
      document.head.append(s);
    });
    scripts.set(src, p);
    return p;
  }
  const loadGis = () => loadScript('https://accounts.google.com/gsi/client');
  function loadPicker() {
    if (!pickerPromise) {
      pickerPromise = loadScript('https://apis.google.com/js/api.js').then(() => new Promise((resolve, reject) => {
        window.gapi.load('picker', { callback: resolve, onerror: () => reject(Error('Google 파일 선택기를 불러오지 못했습니다.')), timeout: 15000, ontimeout: () => reject(Error('Google 파일 선택기 응답이 없습니다.')) });
      })).catch(e => { pickerPromise = null; throw e; });
    }
    return pickerPromise;
  }

  function message(text, error = false) {
    const box = $('drive-notice');
    $('drive-message').textContent = text || '';
    box.hidden = !text && !needsReconnect;
    box.dataset.error = error ? '1' : '0';
    if (error) $('drive-panel-message').textContent = text || '';
    else $('drive-panel-message').textContent = '';
  }

  // Drive actions unlock only after signing in with the user's own Google account.
  function signedIn() { return !!(configured && user && !needsReconnect); }
  function recentKey() {
    if (!user) return '';
    const id = user.permissionId || user.emailAddress || '';
    return id ? RECENT + ':' + id : '';
  }
  function recent() {
    try {
      const key = recentKey();
      if (!key || !signedIn()) return [];
      const a = JSON.parse(localStorage.getItem(key));
      return Array.isArray(a) ? a.filter(x => x && typeof x.id === 'string' && typeof x.name === 'string').map(x => ({ id: x.id, name: x.name })).slice(0, 8) : [];
    } catch { return []; }
  }
  function writeRecent(a) {
    const key = recentKey();
    if (!key || !signedIn()) return;
    try { localStorage.setItem(key, JSON.stringify(a.slice(0, 8).map(x => ({ id: x.id, name: x.name })))); } catch {}
    renderRecent();
  }
  function addRecent(m) { writeRecent([{ id: m.id, name: m.name }, ...recent().filter(x => x.id !== m.id)]); }
  function renderRecent() {
    const list = $('drive-recent');
    list.replaceChildren();
    const items = recent();
    if (configured && !signedIn()) { list.append(el('p', 'drive-muted', '로그인하면 내 Google Drive의 최근 파일이 표시됩니다.')); return; }
    if (!items.length) { list.append(el('p', 'drive-muted', '최근에 연 드라이브 파일이 없습니다.')); return; }
    for (const item of items) {
      const row = el('div', 'drive-recent-row');
      const open = el('button', 'wb drive-recent-open', item.name);
      open.type = 'button'; open.title = item.name; open.disabled = !signedIn() || signingOut;
      open.onclick = () => openId(item.id, null);
      const remove = el('button', 'wb drive-icon', '×');
      remove.type = 'button'; remove.disabled = !signedIn() || signingOut; remove.title = '최근 목록에서 제거'; remove.setAttribute('aria-label', item.name + ' 최근 목록에서 제거');
      remove.onclick = () => writeRecent(recent().filter(x => x.id !== item.id));
      row.append(open, remove); list.append(row);
    }
  }

  function persist() {
    try { window.mdsOffline?.capture(); } catch {}
    try {
      if (draft) sessionStorage.setItem(DRAFT_LINK, JSON.stringify({ ...draft, draft: editor.draftKey() }));
      else sessionStorage.removeItem(DRAFT_LINK);
      if (!link) { sessionStorage.removeItem(LINK); return; }
      sessionStorage.setItem(LINK, JSON.stringify({
        id: link.meta.id, meta: link.meta, account: link.account,
        dirty: dirty(link), crlf: link.crlf, bom: link.bom, readOnly: link.readOnly,
        resourceKey: link.resourceKey || '', draft: editor.draftKey()
      }));
    } catch {}
  }

  function setState(b, state, detail = '') {
    b.state = state; b.detail = detail;
    if (b === link) renderUI();
  }
  function renderUI() {
    $('drive-account').textContent = user ? (user.emailAddress || user.displayName || 'Google 계정') : (needsReconnect || link ? '다시 연결 필요' : '로그인하지 않음');
    $('drive-login').hidden = !!user && !needsReconnect;
    $('drive-login').textContent = needsReconnect || (link && !user) ? '구글 다시 연결' : 'Google 로그인';
    $('drive-logout').hidden = !user && !needsReconnect;
    $('drive-reconnect').hidden = !!launch || (!needsReconnect && !(link && !user && configured));
    $('drive-setup').hidden = configured;
    for (const id of ['drive-login', 'drive-logout']) $(id).disabled = !configured || signingOut;
    for (const id of ['drive-blank', 'drive-open', 'drive-new', 'drive-folder-pick', 'drive-create-submit']) {
      if (creating && id === 'drive-create-submit') $(id).disabled = true;
      else $(id).disabled = !signedIn() || signingOut;
    }
    $('drive-lock').hidden = !configured || signedIn();
    $('btn-drive').title = configured ? 'Google Drive' : 'Google Drive · 설정 필요';

    const driveBtn = $('btn-drive'), driveLabel = $('btn-drive-label');
    if (signedIn()) {
      driveLabel.textContent = '드라이브';
      driveBtn.title = 'Google Drive'; driveBtn.setAttribute('aria-label', 'Google Drive');
      driveBtn.classList.remove('drive-locked');
    } else {
      driveLabel.textContent = '로그인';
      driveBtn.title = 'Google 로그인 · 로그인하면 Google Drive와 AI 문서 도우미를 사용할 수 있어요';
      driveBtn.setAttribute('aria-label', 'Google 로그인');
      driveBtn.classList.add('drive-locked');
    }
    const chip = $('account-chip');
    chip.hidden = !signedIn();
    if (signedIn()) {
      const email = user.emailAddress || user.displayName || 'Google 계정';
      $('account-chip-email').textContent = email;
      $('account-chip-avatar').textContent = (user.displayName || email).trim().charAt(0).toUpperCase();
      chip.title = email;
    }
    $('account-logout').disabled = signingOut;
    $('drive-badge').hidden = configured;
    const st = $('drive-state'), saveBtn = $('drive-save');
    st.hidden = !link && !draft; saveBtn.hidden = !link && !draft;
    queueMicrotask(notifyExtensions);
    if (!link && draft) {
      st.textContent = 'Drive 저장 전'; st.dataset.state = '저장 전';
      st.title = '새 문서 · 처음 저장할 때 파일 이름을 입력합니다';
      saveBtn.disabled = !signedIn() || signingOut || creating;
    }
    renderRecentIfChanged();
    renderLinkState();
  }
  let lastRecentUser = null;
  function renderRecentIfChanged() {
    const current = signedIn() ? recentKey() : '';
    if (current !== lastRecentUser) { lastRecentUser = current; renderRecent(); }
  }
  let extensionSignature = '';
  function notifyExtensions() {
    const sig = [signedIn(), user?.permissionId || user?.emailAddress || '', link?.meta.id || '',
      link?.meta.name || '', editor.snapshot().generation, !!link?.readOnly, signingOut].join('|');
    if (sig === extensionSignature) return;
    extensionSignature = sig;
    document.dispatchEvent(new Event('mds-drive-change'));
  }
  function renderLinkState() {
    const st = $('drive-state'), saveBtn = $('drive-save');
    if (link) {
      st.textContent = link.readOnly ? '읽기 전용' : (link.state || '저장됨');
      st.dataset.state = link.state || '저장됨';
      st.title = link.detail || ('Google Drive · ' + link.meta.name + ' · ' + st.textContent);
      saveBtn.disabled = link.readOnly || signingOut || !signedIn();
    }
    $('drive-current').hidden = !link || !signedIn();
    if (link) {
      $('drive-rename').disabled = !signedIn() || signingOut || renaming || link.meta.capabilities?.canRename === false || (link.readOnly && link.meta.capabilities?.canRename !== true);
      $('drive-current-name').textContent = link.meta.name;
      $('drive-direct').href = 'https://drive.google.com/file/d/' + encodeURIComponent(link.meta.id) + '/view';
    }
  }

  function validToken() { return !!token && expires > Date.now() + 60000; }

  // Must be called directly from a click handler whenever possible, so the popup is allowed.
  function authorize(interactive) {
    if (authPromise) return authPromise;
    if (!configured) return Promise.reject(Error('Google Drive 설정이 필요합니다.'));
    const epoch = authEpoch;
    const run = () => new Promise((resolve, reject) => {
      let done = false;
      const finish = (err, value) => {
        if (done) return;
        done = true; clearTimeout(timer);
        err ? reject(err) : resolve(value);
      };
      const timer = setTimeout(() => finish(Error('Google 로그인 응답이 없습니다. 다시 연결해 주세요.')), interactive ? 120000 : 20000);
      try {
        if (!tokenClient) {
          tokenClient = window.google.accounts.oauth2.initTokenClient({
            client_id: clientId, scope: SCOPE, include_granted_scopes: false,
            callback: () => {}, error_callback: () => {}
          });
        }
        tokenClient.callback = r => {
          if (done) return;
          if (epoch !== authEpoch) return finish(Error('로그인이 취소되었습니다.'));
          if (!r || r.error || !r.access_token) return finish(Error(r?.error === 'access_denied' ? 'Google Drive 접근 권한이 허용되지 않았습니다.' : 'Google 로그인에 실패했습니다.'));
          const scopes = String(r.scope || '').split(/\s+/);
          if (!scopes.includes(SCOPE)) return finish(Error('Google Drive 파일 접근 권한을 선택해야 사용할 수 있습니다.'));
          finish(null, r);
        };
        tokenClient.error_callback = e => finish(Error(e?.type === 'popup_failed_to_open' ? '로그인 팝업이 차단되었습니다. 다시 연결을 눌러 주세요.' : e?.type === 'popup_closed' ? 'Google 로그인 창이 닫혔습니다.' : 'Google 로그인에 실패했습니다.'));
        const opts = { prompt: !interactive ? 'none' : (!user && !link ? 'select_account' : '') };
        // login_hint keeps renewal on the same account.
        if (user?.emailAddress) opts.login_hint = user.emailAddress;
        else if (link?.account?.emailAddress) opts.login_hint = link.account.emailAddress;
        tokenClient.requestAccessToken(opts);
      } catch (e) { finish(e); }
    });

    const ready = window.google?.accounts?.oauth2;
    const first = ready ? run() : loadGis().then(run);
    authPromise = first.then(async r => {
      const res = await fetch(API + 'about?fields=user(displayName,emailAddress,permissionId)', {
        headers: { Authorization: 'Bearer ' + r.access_token }, cache: 'no-store'
      });
      if (!res.ok) throw await httpError(res);
      const data = await res.json();
      if (epoch !== authEpoch) throw Error('로그인이 취소되었습니다.');
      const next = data.user || {};
      const expected = user || link?.account || draft?.account;
      const same = !expected || (expected.permissionId && next.permissionId
        ? expected.permissionId === next.permissionId
        : expected.emailAddress === next.emailAddress);
      if (!same) {
        throw Error('다른 Google 계정이 선택되었습니다. 기존 계정으로 다시 연결하거나 로그아웃한 뒤 새 계정으로 로그인하세요.');
      }
      token = r.access_token;
      expires = Date.now() + (Number(r.expires_in) || 3600) * 1000;
      user = next;
      needsReconnect = false;
      message('');
      renderUI();
      return token;
    }).catch(e => {
      if (epoch === authEpoch && (user || link || !interactive)) {
        token = ''; expires = 0;
        needsReconnect = true;
        message((e.message || 'Google 연결이 만료되었습니다.') + ' 다시 연결해 주세요.', true);
      }
      renderUI();
      throw e;
    }).finally(() => { authPromise = null; renderUI(); });
    return authPromise;
  }

  function requireLogin() {
    if (signedIn()) return true;
    message('Google 로그인 후 내 Google Drive를 사용할 수 있습니다.');
    openPanel();
    return false;
  }

  async function ensure(interactive = false) {
    if (!user) throw Object.assign(Error('먼저 Google 로그인을 해 주세요.'), { auth: true });
    if (validToken()) return token;
    if (authPromise) return authPromise;
    if (interactive) return authorize(true);
    if ((!user && !link) || needsReconnect) {
      throw Object.assign(Error('Google에 다시 연결해 주세요.'), { auth: true });
    }
    return authorize(false);
  }

  async function httpError(res) {
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch {}
    let text = 'Google Drive 요청에 실패했습니다 (' + res.status + ').';
    if (res.status === 401) text = 'Google 로그인이 만료되었습니다. 다시 연결해 주세요.';
    else if (res.status === 403) text = 'Google Drive 접근이 거부되었습니다. 파일 권한과 저장 공간을 확인해 주세요.';
    else if (res.status === 404) text = 'Google Drive에서 파일을 찾을 수 없습니다. 구글 드라이브에서 열기로 다시 선택하세요.';
    else if (res.status === 429) text = 'Google Drive 요청이 너무 많습니다. 잠시 후 다시 시도하세요.';
    return Object.assign(Error(text), { status: res.status, detail });
  }

  async function request(url, options = {}) {
    const epoch = authEpoch;
    if (!signedIn()) throw Object.assign(Error('먼저 Google 로그인을 해 주세요.'), { auth: true });
    let t = await ensure(false);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (epoch !== authEpoch) throw Error('Google 로그인이 종료되었습니다.');
      const headers = { ...(options.headers || {}), Authorization: 'Bearer ' + t };
      let res;
      try { res = await fetch(url, { ...options, headers, cache: 'no-store' }); }
      catch { throw Error('Google Drive에 연결하지 못했습니다. 네트워크를 확인한 뒤 다시 저장하세요.'); }
      if (epoch !== authEpoch) throw Error('Google 로그인이 종료되었습니다.');
      if (res.status === 401 && attempt === 0) {
        if (token === t) { token = ''; expires = 0; }
        t = await ensure(false);
        // Before retrying a write, the caller must recheck for remote changes.
        if (options.onUnauthorized) throw Object.assign(Error('인증이 갱신되었습니다.'), { retry: true });
        continue;
      }
      if (!res.ok) {
        if (res.status === 401) { token = ''; needsReconnect = true; renderUI(); }
        throw await httpError(res);
      }
      return res;
    }
    throw Error('Google에 다시 연결해 주세요.');
  }

  function resourceHeaders(id, resourceKey) {
    return resourceKey ? { 'X-Goog-Drive-Resource-Keys': id + '/' + resourceKey } : {};
  }
  async function metadata(id, resourceKey) {
    const r = await request(API + 'files/' + encodeURIComponent(id) + '?supportsAllDrives=true&fields=' + encodeURIComponent(FIELDS), { headers: resourceHeaders(id, resourceKey) });
    return r.json();
  }
  function supported(m) {
    if (m.mimeType === FOLDER || /^application\/vnd\.google-apps\./.test(m.mimeType || '')) return false;
    const name = String(m.name || '');
    if (/\.(md|markdown|mdown|txt)$/i.test(name)) return true;
    // Generic binary files must have a Markdown or text extension.
    // Some Markdown files have no extension; allow those only with an explicit text type.
    if (!/\.[^./]+$/.test(name)) return ['text/markdown', 'text/x-markdown', 'text/plain', 'text/x-web-markdown'].includes(m.mimeType);
    return ['text/markdown', 'text/x-markdown', 'text/x-web-markdown'].includes(m.mimeType);
  }
  async function download(id, resourceKey) {
    for (let i = 0; i < 2; i++) {
      const before = await metadata(id, resourceKey);
      if (before.trashed) throw Error('휴지통에 있는 파일입니다. Google Drive에서 복원한 뒤 다시 여세요.');
      if (!supported(before)) throw Error('마크다운(.md) 또는 텍스트(.txt) 파일만 열 수 있습니다.');
      if (before.capabilities?.canDownload === false) throw Error('이 파일을 읽을 권한이 없습니다.');
      if (Number(before.size) > MAX) throw Error('5MB 이하의 마크다운 파일만 열 수 있습니다.');
      const r = await request(API + 'files/' + encodeURIComponent(id) + '?alt=media&supportsAllDrives=true', { headers: resourceHeaders(id, resourceKey) });
      const bytes = await r.arrayBuffer();
      if (bytes.byteLength > MAX) throw Error('5MB 이하의 마크다운 파일만 열 수 있습니다.');
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
      catch { throw Error('UTF-8 파일이 아닙니다. UTF-8로 변환한 뒤 다시 열어 주세요.'); }
      const after = await metadata(id, resourceKey);
      if (changed(before, after)) continue;
      const bom = text.startsWith('\uFEFF');
      if (bom) text = text.slice(1);
      const crlf = text.includes('\r\n') && !/(^|[^\r])\n/.test(text);
      text = text.replace(/\r\n?/g, '\n');
      return { meta: after, text, bom, crlf };
    }
    throw Error('파일을 불러오는 동안 Drive 내용이 변경되었습니다. 다시 시도하세요.');
  }
  function changed(a, b) {
    if (!a || !b) return true;
    if (b.trashed) return true;
    if (a.modifiedTime !== b.modifiedTime) return true;
    if (String(a.version ?? '') !== String(b.version ?? '')) {
      // Drive also increments version for internal changes. Ignore only demonstrably unchanged content.
      if (a.md5Checksum && b.md5Checksum && a.md5Checksum === b.md5Checksum &&
          a.headRevisionId === b.headRevisionId) return false;
      return true;
    }
    return false;
  }
  function encode(b, text) {
    return (b.bom ? '\uFEFF' : '') + (b.crlf ? text.replace(/\n/g, '\r\n') : text);
  }
  function multipart(meta, text, mime) {
    const boundary = 'mds_' + crypto.randomUUID().replaceAll('-', '');
    const body = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: ' + mime + '; charset=UTF-8\r\n\r\n' +
      text + '\r\n--' + boundary + '--';
    return { body, type: 'multipart/related; boundary=' + boundary };
  }

  function showConflict(b) {
    if (!b || b !== link) return;
    const d = $('drive-conflict');
    if (document.querySelector('dialog[open]') && !d.open) return;
    $('drive-conflict-text').textContent = b.conflict?.trashed
      ? '‘' + b.meta.name + '’ 파일이 Google Drive 휴지통으로 이동되었습니다. 현재 내용은 브라우저 초안에 보관됩니다.'
      : '‘' + b.meta.name + '’ 파일이 다른 곳에서 변경되었습니다. 덮어쓰거나 Drive의 최신 버전을 다시 불러오세요. 현재 편집 내용은 브라우저 초안에 남습니다.';
    $('drive-overwrite').disabled = !!b.conflict?.trashed;
    $('drive-reload').disabled = !!b.conflict?.trashed;
    if (!d.open) d.showModal();
  }

  function schedule(b) {
    clearTimeout(b.timer);
    b.timer = setTimeout(() => { b.timer = null; saveLink(b); }, 3000);
  }

  async function saveLink(b = link, options = {}) {
    if (!b) return true;
    if (b.renamePromise) {
      await b.renamePromise;
      return saveLink(b, options);
    }
    clearTimeout(b.timer); b.timer = null;
    if (b.readOnly) return true;
    if (b.inflight) {
      const ok = await b.inflight;
      if (!ok) return false;
      if (!dirty(b)) return true;
      return saveLink(b, options);
    }
    if (b.conflict && !options.overwrite) {
      showConflict(b);
      return false;
    }
    if (!dirty(b) && !options.overwrite) { setState(b, '저장됨'); persist(); return true; }
    if (navigator.onLine === false) {
      setState(b, '오프라인', '오프라인 · 인터넷에 연결되면 Drive에 자동 저장합니다.');
      persist();
      return false;
    }

    b.inflight = (async () => {
      setState(b, '저장 중');
      try {
        // Save snapshots serially; later edits start another pass.
        do {
          const snapshot = b.content;
          const body = encode(b, snapshot);
          if (new TextEncoder().encode(body).length > MAX) throw Error('5MB를 넘는 파일은 저장할 수 없습니다. MD 저장으로 내려받으세요.');
          let completed = false;
          for (let attempt = 0; attempt < 2 && !completed; attempt++) {
            await ensure(false);
            if (b.account?.permissionId && user?.permissionId && b.account.permissionId !== user.permissionId)
              throw Error('이 문서를 연 Google 계정과 현재 계정이 다릅니다.');
            const remote = await metadata(b.meta.id, b.resourceKey);
            const conflict = options.overwrite
              ? (remote.trashed || changed(b.conflict || b.meta, remote))
              : changed(b.meta, remote);
            if (conflict) {
              b.conflict = remote;
              setState(b, '오류', 'Drive에서 파일이 변경되었습니다. 눌러서 해결하세요.');
              persist(); showConflict(b);
              return false;
            }
            try {
              const mime = ['text/markdown', 'text/x-markdown', 'text/plain'].includes(b.meta.mimeType) ? b.meta.mimeType : 'text/markdown';
              const r = await request(UPLOAD + '/' + encodeURIComponent(b.meta.id) + '?uploadType=media&supportsAllDrives=true&fields=' + encodeURIComponent(FIELDS), {
                method: 'PATCH',
                headers: { 'Content-Type': mime + '; charset=UTF-8', ...resourceHeaders(b.meta.id, b.resourceKey) },
                body, onUnauthorized: true
              });
              b.meta = await r.json();
              b.saved = snapshot;
              options = {};
              b.conflict = null;
              completed = true;
            } catch (e) {
              if (e.retry && attempt === 0) continue;
              throw e;
            }
          }
          if (!completed) throw Error('Google Drive에 저장하지 못했습니다.');
          persist();
        } while (dirty(b) && (!b.timer || b !== link));
        if (dirty(b)) {
          setState(b, '저장 중');
        } else {
          setState(b, '저장됨');
          if (b === link && !needsReconnect) message('');
        }
        return true;
      } catch (e) {
        if (e.retry) e = Error('Google 인증이 갱신되었습니다. 저장 버튼을 눌러 다시 시도하세요.');
        setState(b, '오류', e.message);
        if (b === link) message(e.message + ' 편집 내용은 브라우저에 보관됩니다.', true);
        else if (!needsReconnect) message('이전 문서 ‘' + b.meta.name + '’을 Drive에 저장하지 못했습니다. 내용은 브라우저 ‘초안’에 남아 있습니다.', true);
        return false;
      } finally {
        b.inflight = null;
        persist(); renderUI();
      }
    })();
    return b.inflight;
  }

  function detach() {
    if (!link) return;
    const old = link;
    old.content = editor.text();
    clearTimeout(old.timer); old.timer = null;
    link = null;
    if ($('drive-conflict').open) $('drive-conflict').close();
    if (dirty(old) || old.inflight) {
      detachedPending.add(old);
      const p = old.conflict ? Promise.resolve(false) : saveLink(old);
      old.pendingSwitch = p;
      p.finally(() => detachedPending.delete(old));
      detachedPending.add(old);
      if (old.conflict) message('충돌이 있던 ‘' + old.meta.name + '’ 문서는 브라우저 ‘초안’에 보관했습니다.', true);
      // Keep reference for reopening even after the pending set changes.
      recentWrites.set(old.meta.id, p);
    } else if (old.inflight) {
      recentWrites.set(old.meta.id, old.inflight);
    }
    persist(); renderUI();
  }
  const recentWrites = new Map();

  function attach(data, resourceKey) {
    internal = true;
    try { editor.replace(data.text, data.meta.name); }
    finally { internal = false; }
    link = {
      meta: data.meta, account: user ? { ...user } : null,
      content: editor.text(), saved: editor.text(),
      bom: data.bom, crlf: data.crlf, resourceKey: resourceKey || '',
      readOnly: data.meta.capabilities?.canEdit === false,
      state: '저장됨', timer: null, inflight: null, conflict: null
    };
    addRecent(data.meta);
    persist(); renderUI();
    if (link.readOnly) message('읽기 전용 파일입니다. 수정한 내용은 ‘드라이브에 새로 저장’으로 새 파일에 저장할 수 있습니다.');
  }

  async function openId(id, resourceKey, preloaded) {
    if (!configured || busy || signingOut || !requireLogin()) return;
    busy = true;
    try {
      await ensure(true);
      closePanel();
      const previous = [...detachedPending].filter(b => b.meta.id === id);
      if (link?.meta.id === id && dirty(link)) {
        const ok = await saveLink(link);
        if (!ok && !confirm('Drive에 저장하지 못한 변경 내용이 있습니다. 브라우저 초안에 보관한 채 Drive 파일을 다시 열까요?')) return;
      }
      if (recentWrites.has(id)) await recentWrites.get(id);
      for (const p of previous) if (p.inflight) await p.inflight;

      const start = editor.snapshot();
      message('Google Drive에서 파일을 불러오는 중…');
      const data = preloaded || await download(id, resourceKey);
      const now = editor.snapshot();
      if (now.generation !== start.generation || now.request !== start.request) {
        message('다른 문서를 열어서 드라이브 파일 열기를 취소했습니다.');
        return;
      }
      if (now.text !== start.text && !confirm('불러오는 동안 현재 문서가 수정되었습니다. 현재 내용을 초안에 보관하고 Drive 파일을 열까요?')) { message(''); return; }
      if (now.text === start.text && !editor.confirmSwitch('Google Drive 파일을 열까요?')) { message(''); return; }
      if (!editor.saveLocal()) { message('현재 문서를 브라우저에 저장하지 못했습니다. MD 저장으로 내려받은 뒤 다시 시도하세요.', true); return; }
      message('');
      attach(data, resourceKey);
      editor.live(data.meta.name + ' 파일을 Google Drive에서 열었습니다.');
    } catch (e) {
      message(e.message, true); openPanel();
    } finally { busy = false; renderUI(); }
  }

  function showPicker(kind) {
    return new Promise((resolve, reject) => {
      try {
        const p = window.google.picker;
        const builder = new p.PickerBuilder();
        if (kind === 'folder') {
          const folders = new p.DocsView(p.ViewId.FOLDERS)
            .setSelectFolderEnabled(true).setIncludeFolders(true).setMimeTypes(FOLDER);
          builder.addView(folders).setTitle('저장할 폴더 선택');
        } else {
          const mimes = 'text/markdown,text/plain,text/x-markdown,text/x-web-markdown,application/x-markdown,application/octet-stream';
          const mine = new p.DocsView(p.ViewId.DOCS).setIncludeFolders(true).setMimeTypes(mimes).setEnableDrives(false);
          const shared = new p.DocsView(p.ViewId.DOCS).setIncludeFolders(true).setOwnedByMe(false).setMimeTypes(mimes);
          const starred = new p.DocsView(p.ViewId.DOCS).setIncludeFolders(true).setStarred(true).setMimeTypes(mimes);
          builder.addView(mine).addView(shared).addView(starred).setTitle('마크다운 파일 열기');
        }
        builder.setOAuthToken(token).setDeveloperKey(apiKey).setLocale('ko');
        if (appId) builder.setAppId(appId);
        const width = Math.max(300, Math.min(900, innerWidth - 24));
        const height = Math.max(350, Math.min(600, innerHeight - 60));
        builder.setSize(width, height);
        builder.setCallback(data => {
          const action = data.action;
          if (action === 'picked' || action === 'cancel' || action === 'error') {
            try { activePicker?.setVisible(false); activePicker?.dispose?.(); } catch {}
            activePicker = null;
            if (action === 'picked') resolve(data.docs?.[0] || null);
            else if (action === 'error') reject(Error('Google 파일 선택기에서 오류가 발생했습니다. 다시 시도하세요.'));
            else resolve(null);
          }
        });
        activePicker = builder.build();
        activePicker.setVisible(true);
      } catch (e) { reject(e); }
    });
  }

  async function openPicker() {
    if (!configured || busy || activePicker || signingOut || !requireLogin()) return;
    try {
      const auth = ensure(true);
      const picker = loadPicker();
      await Promise.all([auth, picker]);
      closePanel();
      const doc = await showPicker('file');
      if (!doc) return;
      if (!supported({ name: doc.name, mimeType: doc.mimeType })) {
        message('선택한 파일은 마크다운 파일이 아닙니다. .md, .markdown 또는 .txt 파일을 선택하세요.', true);
        openPanel();
        return;
      }
      await openId(doc.id, doc.resourceKey || null);
    } catch (e) { message(e.message, true); openPanel(); }
  }

  function updateFolder() {
    $('drive-folder-name').textContent = folder ? folder.name : '내 드라이브';
    $('drive-folder-root').hidden = !folder;
  }
  async function newDialog() {
    if (!configured || creating || signingOut || !requireLogin()) return;
    try {
      await ensure(true);
      closePanel();
      const name = editor.name() || '문서.md';
      $('drive-file-name').value = /\.(md|markdown|mdown|txt)$/i.test(name) ? name : name + '.md';
      folder = draft?.folder ? { ...draft.folder } : null; updateFolder();
      $('drive-create-title').textContent = draft ? '새 문서를 Drive에 저장' : '드라이브에 새로 저장';
      $('drive-create-error').textContent = '';
      $('drive-create').showModal();
      $('drive-file-name').focus(); $('drive-file-name').select();
      loadPicker().catch(() => {});
    } catch (e) { message(e.message, true); openPanel(); }
  }

  async function chooseFolder() {
    if (!requireLogin()) return;
    try {
      await Promise.all([ensure(true), loadPicker()]);
      // Native modal dialogs cover the Picker iframe, so hide this dialog temporarily.
      $('drive-create').close();
      const doc = await showPicker('folder');
      if (doc) folder = { id: doc.id, name: doc.name || '선택한 폴더', resourceKey: doc.resourceKey || '' };
      updateFolder();
    } catch (e) {
      $('drive-create-error').textContent = e.message;
    } finally {
      if (!$('drive-create').open) $('drive-create').showModal();
    }
  }

  async function createFile(e) {
    e.preventDefault();
    if (creating) return;
    if (!signedIn()) { $('drive-create-error').textContent = '먼저 Google 로그인을 해 주세요.'; return; }
    let name = $('drive-file-name').value.trim();
    if (!name || /[\\\/]/.test(name) || name === '.' || name === '..') {
      $('drive-create-error').textContent = '올바른 파일 이름을 입력하세요.'; return;
    }
    if (!/\.(md|markdown|mdown|txt)$/i.test(name)) name += '.md';
    creating = true;
    $('drive-create-submit').disabled = true;
    const generation = editor.snapshot().generation;
    const content = editor.text();
    const previous = link;
    const mime = /\.txt$/i.test(name) ? 'text/plain' : 'text/markdown';
    const format = { bom: false, crlf: false };
    try {
      await ensure(true);
      checkDraftAccount();
      if (new TextEncoder().encode(content).length > MAX) throw Error('5MB 이하의 파일만 저장할 수 있습니다.');
      const meta = { name, mimeType: mime };
      if (folder) meta.parents = [folder.id];
      const m = multipart(meta, encode(format, content), mime);
      // Creating a new file is never automatically retried after an uncertain network failure.
      const r = await request(UPLOAD + '?uploadType=multipart&supportsAllDrives=true&fields=' + encodeURIComponent(FIELDS), {
        method: 'POST', headers: { 'Content-Type': m.type, ...(folder ? resourceHeaders(folder.id, folder.resourceKey) : {}) },
        body: m.body, onUnauthorized: true
      });
      const saved = await r.json();
      addRecent(saved);
      $('drive-create').close();
      if (editor.snapshot().generation !== generation || link !== previous) {
        message('‘' + saved.name + '’ 파일을 Google Drive에 새로 저장했습니다. 현재 다른 문서가 열려 있어 연결하지 않았습니다.');
        return;
      }
      // Preserve the original file's pending edits before linking this document to the new copy.
      // Save-as creates a separate file; pending edits remain in that new file.
      if (previous) {
        clearTimeout(previous.timer);
        if (previous.inflight) await previous.inflight;
        clearTimeout(previous.timer);
      }
      draft = null;
      link = {
        meta: saved, account: user ? { ...user } : null,
        content: editor.text(), saved: content, bom: false, crlf: false,
        resourceKey: '', readOnly: false, state: '저장됨',
        timer: null, inflight: null, conflict: null
      };
      editor.rename(saved.name);
      if (dirty(link)) schedule(link), setState(link, '저장 중');
      persist(); message('');
      editor.live(saved.name + ' 파일을 Google Drive에 저장했습니다.');
    } catch (err) {
      $('drive-create-error').textContent = err.retry ? 'Google 인증이 갱신되었습니다. 저장을 다시 눌러 주세요.' : err.message;
      if (!$('drive-create').open) $('drive-create').showModal();
    } finally {
      creating = false; $('drive-create-submit').disabled = false; renderUI();
    }
  }

  async function reconnect() {
    try {
      await authorize(true);
      message('');
      if (link && dirty(link)) await saveLink(link);
      if (launch) await runLaunch();
    } catch (e) { message(e.message, true); }
  }

  async function login() {
    try {
      await (signedIn() && validToken() ? Promise.resolve(token) : authorize(true));
      message('');
      loadPicker().catch(() => {});
      if (link && dirty(link)) await saveLink(link);
      if (launch) await runLaunch();
    } catch (e) { message(e.message, true); }
    renderUI();
  }

  async function logout() {
    if (signingOut) return;
    signingOut = true; renderUI();
    try {
      if (link?.renamePromise) await link.renamePromise;
      if (link && dirty(link) && !link.conflict && validToken()) await saveLink(link);
      for (const b of detachedPending) if (b.inflight) await b.inflight;
      if (link && (dirty(link) || link.readOnly && editor.edited())) {
        if (!confirm('Drive에 저장되지 않은 내용이 있습니다. 브라우저 초안에 보관하고 로그아웃할까요?')) return;
      }
      if (draftDirty() && !confirm('Drive에 저장되지 않은 새 문서가 있습니다. 브라우저 초안에 보관하고 로그아웃할까요?')) return;
      if (!editor.saveLocal()) { message('브라우저 초안 저장에 실패했습니다. MD 저장으로 내려받은 뒤 로그아웃하세요.', true); return; }
      const old = token;
      authEpoch++;
      if (link) clearTimeout(link.timer);
      link = null;
      draft = null;
      const oldRecentKey = recentKey();
      token = ''; expires = 0; user = null; needsReconnect = false; authPromise = null;
      folder = null;
      for (const id of ['drive-create', 'drive-conflict', 'drive-rename-dialog']) if ($(id).open) $(id).close();
      if (old && window.google?.accounts?.oauth2) {
        try { window.google.accounts.oauth2.revoke(old, () => {}); } catch {}
      }
      try { localStorage.removeItem(RECENT); if (oldRecentKey) localStorage.removeItem(oldRecentKey); } catch {}
      if (activePicker) { try { activePicker.setVisible(false); } catch {} activePicker = null; }
      persist(); renderRecent(); message('');
      document.dispatchEvent(new Event('mds-drive-logout'));
      editor.live('Google에서 로그아웃했습니다.');
    } finally { signingOut = false; renderUI(); }
  }

  function openPanel() {
    if (document.querySelector('dialog[open]')) return;
    panel.hidden = false;
    positionPanel();
    $('btn-drive').setAttribute('aria-expanded', 'true');
    renderRecent(); renderUI();
  }
  function positionPanel() {
    const bar = document.querySelector('.web-bar').getBoundingClientRect();
    if (innerWidth > 760) {
      const btn = $('btn-drive').getBoundingClientRect();
      panel.style.top = Math.round(bar.bottom + 6) + 'px';
      panel.style.left = Math.round(Math.max(8, Math.min(btn.left, innerWidth - 392))) + 'px';
      panel.style.maxHeight = '';
    } else {
      const vv = window.visualViewport;
      const top = Math.max(8, Math.round(bar.bottom + 4));
      const bottom = vv ? vv.height + vv.offsetTop : innerHeight;
      panel.style.top = top + 'px';
      panel.style.left = '';
      panel.style.maxHeight = Math.max(120, Math.floor(bottom - top - 8)) + 'px';
    }
  }
  window.addEventListener('resize', () => { if (!panel.hidden) positionPanel(); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { if (!panel.hidden) positionPanel(); });

  function closePanel(focus = false) {
    panel.hidden = true;
    $('btn-drive').setAttribute('aria-expanded', 'false');
    if (focus) $('btn-drive').focus();
  }

  document.addEventListener('mds-before-switch', () => {
    draft = null;
    if (!internal || link) detach();
    else { persist(); renderUI(); }
  });
  document.addEventListener('mds-edit', () => {
    if (!link) return;
    link.content = editor.text();
    persist();
    if (link.readOnly) {
      message('읽기 전용 파일입니다. 수정 내용은 브라우저에 보관됩니다. ‘드라이브에 새로 저장’을 사용하세요.', true);
      return;
    }
    if (link.conflict) { setState(link, '오류', 'Drive에서 파일이 변경되었습니다.'); return; }
    if (!dirty(link) && !link.inflight) {
      clearTimeout(link.timer); link.timer = null; setState(link, '저장됨'); return;
    }
    setState(link, '저장 중');
    schedule(link);
  });
  document.addEventListener('mds-local-saved', persist);

  $('btn-drive').onclick = async () => {
    if (!signedIn()) {
      // Signed out: the toolbar button is the single Google sign-in for Drive and AI.
      if (!configured) { openPanel(); return; }
      await login();
      if (signedIn() || $('drive-panel-message').textContent) openPanel();
      return;
    }
    panel.hidden ? openPanel() : closePanel();
  };
  $('account-logout').onclick = () => logout();
  $('drive-close').onclick = () => closePanel(true);
  $('drive-login').onclick = login;
  $('drive-reconnect').onclick = reconnect;
  $('drive-logout').onclick = logout;
  $('drive-open').onclick = openPicker;
  $('drive-new').onclick = newDialog;
  $('drive-save').onclick = () => {
    if (draft && !link) { newDialog(); return; }
    if (!link) return;
    if (!requireLogin()) return;
    if (link.conflict) { showConflict(link); return; }
    if (!validToken()) {
      authorize(true).then(() => saveLink(link)).catch(e => message(e.message, true));
    } else saveLink(link);
  };
  $('drive-state').onclick = () => {
    if (draft && !link) { openPanel(); return; }
    if (!link) return;
    if (link.conflict) showConflict(link);
    else if (link.state === '오류') $('drive-save').click();
    else openPanel();
  };
  $('drive-create-form').addEventListener('submit', createFile);
  $('drive-folder-pick').onclick = chooseFolder;
  $('drive-folder-root').onclick = () => { folder = null; updateFolder(); };
  for (const b of document.querySelectorAll('[data-drive-close]')) b.onclick = () => {
    if (creating && b.closest('dialog') === $('drive-create')) return;
    if (renaming && b.closest('dialog') === $('drive-rename-dialog')) return;
    b.closest('dialog').close();
  };
  $('drive-create').addEventListener('cancel', e => { if (creating) e.preventDefault(); });

  $('drive-overwrite').onclick = async () => {
    const b = link;
    $('drive-conflict').close();
    if (!b || !requireLogin()) return;
    b.content = editor.text();
    await saveLink(b, { overwrite: true });
  };
  $('drive-reload').onclick = async () => {
    const b = link;
    if (!b || !requireLogin()) return;
    const button = $('drive-reload');
    button.disabled = true;
    try {
      if (b.inflight) await b.inflight;
      const before = editor.text();
      const data = await download(b.meta.id, b.resourceKey);
      if (b !== link) return;
      if (editor.text() !== before && !confirm('불러오는 동안 문서가 수정되었습니다. 현재 내용을 초안에 보관하고 Drive 버전을 불러올까요?')) return;
      if (!editor.saveLocal()) throw Error('현재 내용을 초안에 보관하지 못했습니다. MD 저장으로 내려받으세요.');
      // Keep even an untouched current document before replacing it.
      editor.preserve();
      $('drive-conflict').close();
      clearTimeout(b.timer);
      link = null; // This linked version is intentionally discarded; its local draft remains.
      attach(data, b.resourceKey);
      message('');
    } catch (e) {
      $('drive-conflict').close();
      message(e.message, true);
    } finally { button.disabled = false; renderUI(); }
  };

  document.addEventListener('click', e => {
    if (!panel.hidden && !panel.contains(e.target) && !$('btn-drive').contains(e.target) && !$('drive-state').contains(e.target)) closePanel();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) closePanel(true);
  });
  window.addEventListener('beforeunload', e => {
    persist();
    if (dirty(link) || link?.inflight || creating || renaming || draftDirty() ||
        [...detachedPending].some(b => dirty(b) || b.inflight)) {
      e.preventDefault(); e.returnValue = true;
    }
  });
  window.addEventListener('online', () => {
    if (link && dirty(link) && !link.conflict) {
      if (signedIn()) saveLink(link);
      else message('다시 온라인 상태입니다. Google에 다시 연결하면 Drive에 저장합니다.');
    }
    for (const b of detachedPending) {
      if (dirty(b) && !b.conflict && !b.inflight && signedIn()) saveLink(b);
    }
  });
  window.addEventListener('offline', () => {
    if (link && !link.readOnly && dirty(link) && !link.conflict)
      setState(link, '오프라인', '오프라인 · 인터넷에 연결되면 Drive에 자동 저장합니다.');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && link && dirty(link) && !link.conflict && validToken()) saveLink(link);
  });


  function draftDirty() { return !!draft && !link && editor.text().length > 0; }

  function checkDraftAccount() {
    const a = draft?.account;
    if (a && user) {
      const same = a.permissionId && user.permissionId
        ? a.permissionId === user.permissionId : a.emailAddress === user.emailAddress;
      if (!same) throw Error('새 문서를 만든 Google 계정과 현재 계정이 다릅니다. 기존 계정으로 로그인하세요.');
    }
  }

  function startBlank(targetFolder = null) {
    internal = true;
    try { editor.replace('', ''); }
    finally { internal = false; }
    const stored = editor.preserve();
    draft = { account: user ? { ...user } : null, folder: targetFolder };
    persist(); message('');
    closePanel(); renderUI();
    if (!stored) message('브라우저 초안 저장에 실패했습니다. 작성한 내용은 Drive나 MD 저장으로 저장하세요.', true);
    editor.live('새 문서를 만들었습니다. 처음 저장할 때 파일 이름을 입력합니다.');
    if (matchMedia('(max-width:760px)').matches) requestAnimationFrame(() => $('source').blur());
  }

  function confirmDraftSwitch(action) {
    if (draftDirty()) return confirm('Drive에 저장되지 않은 새 문서가 있습니다. 브라우저 초안에 보관하고 계속할까요?\n\n' + action);
    return editor.confirmSwitch(action);
  }

  $('drive-blank').onclick = () => {
    if (!configured || busy || creating || signingOut || !requireLogin()) return;
    if (!confirmDraftSwitch('새 문서를 만들까요?')) return;
    if (!editor.saveLocal()) {
      message('현재 문서를 브라우저에 저장하지 못했습니다. MD 저장으로 내려받은 뒤 다시 시도하세요.', true);
      openPanel(); return;
    }
    startBlank();
  };

  $('drive-rename').onclick = () => {
    if (!link || renaming || signingOut || !requireLogin()) return;
    renameTarget = link;
    const name = link.meta.name;
    const input = $('drive-rename-name');
    input.value = name;
    $('drive-rename-error').textContent = '';
    closePanel();
    $('drive-rename-dialog').showModal();
    input.focus();
    const ext = name.match(/\.(md|markdown|mdown|txt)$/i);
    input.setSelectionRange(0, ext ? name.length - ext[0].length : name.length);
  };

  $('drive-rename-dialog').addEventListener('cancel', e => { if (renaming) e.preventDefault(); });
  $('drive-rename-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (renaming) return;
    const b = renameTarget, error = $('drive-rename-error');
    if (!signedIn() || signingOut) { error.textContent = '먼저 Google 로그인을 해 주세요.'; return; }
    if (!b || b !== link) { error.textContent = '현재 문서가 변경되었습니다. 창을 닫고 다시 시도하세요.'; return; }
    let name = $('drive-rename-name').value.trim();
    if (!name || /[\\\/]/.test(name) || [...name].some(c => c.charCodeAt(0) < 32) || name === '.' || name === '..') {
      error.textContent = '올바른 파일 이름을 입력하세요.'; return;
    }
    if (!/\.(md|markdown|mdown|txt)$/i.test(name)) {
      const ext = b.meta.name.match(/\.(md|markdown|mdown|txt)$/i);
      name += ext ? ext[0] : '.md';
    }
    if (name === b.meta.name) { $('drive-rename-dialog').close(); return; }

    renaming = true;
    $('drive-rename-submit').disabled = true;
    error.textContent = '';
    const pendingSave = b.inflight;
    clearTimeout(b.timer); b.timer = null;
    let finish;
    b.renamePromise = new Promise(resolve => { finish = resolve; });
    renderUI();
    try {
      if (pendingSave) await pendingSave;
      await ensure(true);
      if (b.account?.permissionId && user?.permissionId && b.account.permissionId !== user.permissionId)
        throw Error('이 문서를 연 Google 계정과 현재 계정이 다릅니다.');
      const remote = await metadata(b.meta.id, b.resourceKey);
      if (remote.trashed) throw Error('휴지통에 있는 파일은 이름을 바꿀 수 없습니다.');
      if (remote.capabilities?.canRename === false) throw Error('이 파일의 이름을 바꿀 권한이 없습니다.');
      const remoteChanged = changed(b.meta, remote);
      let saved;
      try {
        const r = await request(API + 'files/' + encodeURIComponent(b.meta.id) + '?supportsAllDrives=true&fields=' + encodeURIComponent(FIELDS), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json; charset=UTF-8', ...resourceHeaders(b.meta.id, b.resourceKey) },
          body: JSON.stringify({ name }),
          onUnauthorized: true
        });
        saved = await r.json();
      } catch (err) {
        if (err.retry) throw Error('Google 인증이 갱신되었습니다. 이름 바꾸기를 다시 눌러 주세요.');
        throw err;
      }
      const contentUnchanged =
        (remote.md5Checksum && remote.md5Checksum === saved.md5Checksum && remote.headRevisionId === saved.headRevisionId) ||
        (remote.headRevisionId && remote.headRevisionId === saved.headRevisionId);
      if (!remoteChanged && !b.conflict && contentUnchanged) b.meta = saved;
      else b.meta = { ...b.meta, name: saved.name };
      if (signedIn()) writeRecent(recent().map(x => x.id === saved.id ? { id: x.id, name: saved.name } : x));
      if (b === link) editor.rename(saved.name);
      $('drive-rename-dialog').close();
      editor.live('Drive 파일 이름을 변경했습니다: ' + saved.name);
    } catch (err) {
      error.textContent = err.message || '파일 이름을 바꾸지 못했습니다.';
      if (!$('drive-rename-dialog').open && signedIn()) $('drive-rename-dialog').showModal();
    } finally {
      b.renamePromise = null;
      finish();
      renaming = false;
      $('drive-rename-submit').disabled = false;
      if (dirty(b) && !b.conflict) {
        if (b === link) schedule(b);
        else if (signedIn()) saveLink(b);
      }
      persist(); renderUI();
    }
  });

  // Google Drive UI integration: Open with and New.
  let launchRunning = false;
  const validId = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(v);

  function parseLaunch(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid');
    if (value.action === 'open') {
      if (!Array.isArray(value.ids) && (Array.isArray(value.exportIds) || value.exportIds)) {
        throw Error('Google 문서 형식은 열 수 없습니다. 마크다운 파일로 변환한 뒤 열어 주세요.');
      }
      if (!Array.isArray(value.ids) || !value.ids.length || !value.ids.every(validId)) throw Error('invalid');
      const ids = value.ids.slice(0, 20);
      const resourceKeys = Object.create(null);
      if (value.resourceKeys && typeof value.resourceKeys === 'object') {
        for (const id of ids) {
          if (Object.prototype.hasOwnProperty.call(value.resourceKeys, id) && validId(value.resourceKeys[id]))
            resourceKeys[id] = value.resourceKeys[id];
        }
      }
      return { action: 'open', ids, resourceKeys };
    }
    if (value.action === 'create') {
      const folderId = value.folderId || '';
      if (folderId && !validId(folderId)) throw Error('invalid');
      return { action: 'create', folderId, folderResourceKey: validId(value.folderResourceKey) ? value.folderResourceKey : '' };
    }
    throw Error('지원하지 않는 Google Drive 요청입니다.');
  }

  function renderLaunch() {
    $('drive-launch').hidden = !launch;
    if (launch) {
      const action = launch.action === 'open' ? 'Google Drive에서 선택한 파일을 엽니다.' : '새 문서를 만들어 Google Drive의 선택한 폴더에 저장합니다.';
      $('drive-launch-text').textContent = !configured ? 'Google Drive 설정이 필요합니다.' :
        action + (signedIn() ? '' : ' 계속하려면 Google 로그인을 해 주세요.');
      $('drive-launch-go').textContent = signedIn() ? (launch.action === 'open' ? '파일 열기' : '새 문서 만들기') : '로그인하고 계속';
      $('drive-launch-go').disabled = !configured || launchRunning || signingOut;
      $('drive-launch-cancel').disabled = launchRunning;
    }
    renderUI();
  }

  function rememberLaunch() {
    try {
      if (launch) sessionStorage.setItem(LAUNCH, JSON.stringify(launch));
      else sessionStorage.removeItem(LAUNCH);
    } catch {}
  }

  async function runLaunch() {
    if (!launch || launchRunning) return;
    if (!requireLogin()) { renderLaunch(); return; }
    const current = launch;
    launchRunning = true; renderLaunch();
    try {
      if (current.action === 'open') {
        const id = current.ids[0];
        const key = Object.prototype.hasOwnProperty.call(current.resourceKeys || {}, id) ? current.resourceKeys[id] : null;
        const before = editor.snapshot().generation;
        await openId(id, key);
        if (link && link.meta.id === id && editor.snapshot().generation !== before) {
          launch = null;
          if (current.ids.length > 1) message('선택한 파일 중 첫 번째 파일을 열었습니다. 다른 파일은 Google Drive에서 하나씩 열어 주세요.');
        }
      } else {
        if (!confirmDraftSwitch('새 문서를 만들까요?')) return;
        let target = null;
        if (current.folderId) {
          target = { id: current.folderId, name: 'Google Drive에서 선택한 폴더', resourceKey: current.folderResourceKey || '' };
          try {
            const r = await request(API + 'files/' + encodeURIComponent(current.folderId) + '?supportsAllDrives=true&fields=id,name,mimeType,trashed', {
              headers: resourceHeaders(current.folderId, current.folderResourceKey)
            });
            const m = await r.json();
            if (m.mimeType && m.mimeType !== FOLDER) throw Error('저장할 위치가 Google Drive 폴더가 아닙니다.');
            if (m.trashed) throw Error('저장할 폴더가 휴지통에 있습니다.');
            if (m.name) target.name = m.name;
          } catch (e) {
            // Drive can allow creating a file in this folder without exposing the folder metadata.
            if (![403, 404].includes(e.status)) throw e;
          }
        }
        if (!editor.saveLocal()) throw Error('현재 문서를 브라우저에 저장하지 못했습니다.');
        startBlank(target);
        launch = null;
      }
    } catch (e) {
      message(e.message || 'Google Drive 요청을 처리하지 못했습니다.', true);
    } finally {
      launchRunning = false;
      rememberLaunch();
      renderLaunch();
    }
  }

  $('drive-launch-go').onclick = async () => {
    if (!launch || launchRunning || signingOut) return;
    try {
      if (!signedIn() || !validToken()) await authorize(true);
      // The previous document belongs to the same account; preserve any unsaved changes.
      closePanel();
      if (link && dirty(link)) await saveLink(link);
      await runLaunch();
    } catch (e) { message(e.message, true); }
    renderLaunch();
  };
  $('drive-launch-cancel').onclick = () => {
    if (launchRunning) return;
    launch = null; rememberLaunch(); renderLaunch();
  };

  function initLaunch() {
    const url = new URL(location.href);
    try {
      if (url.searchParams.has('state')) {
        const raw = url.searchParams.get('state');
        url.searchParams.delete('state');
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
        if (raw.length > 8192) throw Error('invalid');
        let value;
        try { value = JSON.parse(raw); }
        catch {
          try { value = JSON.parse(decodeURIComponent(raw)); }
          catch { throw Error('invalid'); }
        }
        launch = parseLaunch(value);
      } else if (performance.getEntriesByType('navigation')[0]?.type === 'reload') {
        const pending = sessionStorage.getItem(LAUNCH);
        if (pending) launch = parseLaunch(JSON.parse(pending));
      }
    } catch (e) {
      launch = null;
      message(/Google/.test(e.message || '') ? e.message :
        'Google Drive에서 전달된 파일 정보를 읽을 수 없습니다. Google Drive에서 다시 열어 주세요.', true);
    }
    rememberLaunch();
    renderLaunch();
    if (launch && signedIn()) runLaunch();
  }

  function restoreNewDraft() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(DRAFT_LINK));
      const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
      if (!link && configured && reload && saved?.draft && saved.draft === editor.draftKey()) {
        draft = { account: saved.account || null, folder: saved.folder || null };
        if (draftDirty()) {
          needsReconnect = true;
          message('Google Drive에 저장되지 않은 새 문서가 있습니다. 다시 연결한 뒤 저장하세요.');
        }
      } else sessionStorage.removeItem(DRAFT_LINK);
    } catch {}
  }

  // Fit the editor above the on-screen keyboard.
  function setupViewport() {
    const vv = window.visualViewport;
    let baseline = innerHeight, width = innerWidth;
    const update = () => {
      const body = document.body;
      if (innerWidth !== width) { width = innerWidth; baseline = innerHeight; }
      if (!matchMedia('(max-width:760px)').matches) {
        body.classList.remove('web-keyboard');
        body.style.removeProperty('height');
        return;
      }
      const height = vv ? vv.height : innerHeight;
      const focused = document.activeElement === $('source');
      if (!focused) baseline = Math.max(innerHeight, height);
      else baseline = Math.max(baseline, innerHeight);
      const zoomed = vv && Math.abs(vv.scale - 1) > .05;
      const keyboard = focused && !zoomed && baseline - height > 120;
      body.classList.toggle('web-keyboard', !!keyboard);
      if (keyboard) {
        body.style.height = Math.round(height) + 'px';
        if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
      } else body.style.removeProperty('height');
    };
    if (vv) { vv.addEventListener('resize', update); vv.addEventListener('scroll', update); }
    window.addEventListener('resize', update);
    $('source').addEventListener('focus', update);
    $('source').addEventListener('blur', () => setTimeout(update, 0));
    window.addEventListener('beforeprint', () => document.body.style.removeProperty('height'));
    window.addEventListener('afterprint', update);
  }

  function restore() {
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(LINK)); } catch {}
    const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
    if (!configured || !saved?.meta?.id || !reload || saved.draft !== editor.draftKey() || !saved.draft) {
      try { sessionStorage.removeItem(LINK); } catch {}
      return;
    }
    const text = editor.text();
    link = {
      meta: saved.meta, account: saved.account || null,
      content: text, saved: saved.dirty ? null : text,
      bom: !!saved.bom, crlf: !!saved.crlf, readOnly: !!saved.readOnly,
      resourceKey: saved.resourceKey || '', conflict: null, timer: null, inflight: null,
      state: saved.dirty ? '오류' : '저장됨'
    };
    needsReconnect = true;
    message(saved.dirty ? 'Google Drive에 저장되지 않은 변경 내용이 있습니다. 다시 연결하면 저장합니다.' : 'Google Drive 문서를 계속 사용하려면 다시 연결하세요.');
  }

  window.mdsDrive = {
    saveShortcut() {
      const dialog = document.querySelector('dialog.drive-dialog[open]');
      if (dialog) return true;
      if (!link && !draft) return false;
      $('drive-save').click();
      return true;
    },
    modalOpen() { return !!document.querySelector('dialog.drive-dialog[open]') || !!activePicker; }
  };


  const F = {
    API, UPLOAD, FIELDS, FOLDER, MAX,
    signedIn: () => signedIn() && !signingOut,
    requireLogin,
    account: () => user ? { ...user } : null,
    async token(interactive = false) {
      if (!signedIn() || signingOut) throw Error('먼저 Google 로그인을 해 주세요.');
      return ensure(interactive);
    },
    login,
    current() {
      if (!link) return null;
      return {
        ref: link, meta: { ...link.meta }, resourceKey: link.resourceKey || '',
        readOnly: !!link.readOnly, dirty: dirty(link), saved: link.saved,
        content: link === link ? link.content : '', account: link.account,
        bom: link.bom, crlf: link.crlf, conflict: !!link.conflict
      };
    },
    same(ref) { return !!ref && ref === link; },
    request(path, options = {}, ref = null) {
      const b = ref || link;
      const headers = { ...(options.headers || {}) };
      const url = /^https:/.test(path) ? path : API + path;
      return request(url, { ...options, headers });
    },
    resourceHeaders,
    message,
    openPanel,
    closePanel,
    async open(id, resourceKey) {
      if (!requireLogin()) return;
      if (link?.meta.id === id) return;
      return openId(id, resourceKey || null);
    },
    async pick(kind) {
      if (!requireLogin() || activePicker) return null;
      await Promise.all([ensure(true), loadPicker()]);
      return showPicker(kind);
    },
    async openPicked(doc) {
      if (!doc) return;
      if (!supported(doc)) throw Error('선택한 파일은 마크다운 파일이 아닙니다. .md, .markdown 또는 .txt 파일을 선택하세요.');
      return openId(doc.id, doc.resourceKey || null);
    },
    supported,
    multipart,
    async save() {
      if (!link) return true;
      link.content = editor.text();
      if (!dirty(link) && !link.inflight) return true;
      return saveLink(link);
    },
    async exclusive(ref, fn) {
      const b = ref;
      if (!b || b !== link) throw Error('현재 문서가 변경되었습니다.');
      while (b.renamePromise) await b.renamePromise;
      const pending = b.inflight;
      clearTimeout(b.timer); b.timer = null;
      let finish;
      b.renamePromise = new Promise(resolve => { finish = resolve; });
      try {
        if (pending) await pending;
        if (b.account?.permissionId && user?.permissionId && b.account.permissionId !== user.permissionId)
          throw Error('이 문서를 연 Google 계정과 현재 계정이 다릅니다.');
        const before = await metadata(b.meta.id, b.resourceKey);
        const unchanged = !b.conflict && !changed(b.meta, before);
        try { return await fn(); }
        finally {
          try {
            const after = await metadata(b.meta.id, b.resourceKey);
            if (unchanged && !b.conflict && before.md5Checksum === after.md5Checksum &&
                before.headRevisionId === after.headRevisionId && !after.trashed) b.meta = after;
          } catch {}
        }
      } finally {
        b.renamePromise = null;
        finish();
        if (dirty(b) && !b.conflict) {
          if (b === link) schedule(b);
          else if (signedIn()) saveLink(b);
        }
        persist(); renderUI();
      }
    },
    restoreOffline(record) {
      if (!record || !configured) return false;
      editor.restoreOffline(record.text, record.name || '');
      const l = record.link;
      if (l?.meta?.id) {
        link = {
          meta: l.meta, account: l.account || null,
          content: editor.text(), saved: typeof l.saved === 'string' ? l.saved : null,
          bom: !!l.bom, crlf: !!l.crlf, readOnly: !!l.readOnly,
          resourceKey: l.resourceKey || '', conflict: null, timer: null, inflight: null,
          state: l.saved !== record.text ? '오프라인' : '저장됨'
        };
        if (navigator.onLine && dirty(link)) link.state = '오류';
        if (user && !needsReconnect && (!link.account?.permissionId || link.account.permissionId === user.permissionId)) {
          if (dirty(link)) schedule(link);
          message('');
        } else {
          if (user && !needsReconnect) {
            token = ''; expires = 0; user = null;
          }
          needsReconnect = true;
          message('마지막으로 열었던 문서를 복원했습니다. Google Drive와 동기화하려면 다시 연결하세요.');
        }
      }
      persist(); renderUI();
      return true;
    },
    newInFolder(target) {
      if (!requireLogin() || busy || creating || signingOut) return;
      if (!confirmDraftSwitch('새 문서를 만들까요?')) return;
      if (!editor.saveLocal()) throw Error('현재 문서를 브라우저에 저장하지 못했습니다.');
      startBlank(target);
    }
  };
  window.mdsDriveApi = F;

  // Remove the older recent list, which was not associated with an account.
  try { localStorage.removeItem(RECENT); } catch {}
  restore();
  restoreNewDraft();
  setupViewport();
  initLaunch();
  // Preload only when configured, so a later click can open Google's popup without delay.
  if (configured) {
    loadGis().catch(() => {});
  }
  renderRecent(); renderUI();
})();
