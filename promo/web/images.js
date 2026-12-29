(() => {
  const T = window.mdsTools;
  if (!T) return;
  const { $, editor, drive, el, button, dialog, show, notify, fail, enc, json, list, sameAccount } = T;
  const S = window.mdsImageShared;
  const source = $('source');
  let refreshTimer;
  const loader = S.createLoader(async p => {
    try {
      if (drive.signedIn() && navigator.onLine) {
        const headers = drive.resourceHeaders(p.id, p.resourceKey);
        const meta = await json('files/' + enc(p.id) + '?supportsAllDrives=true&fields=id,mimeType,size,trashed', { headers });
        if (meta.trashed) throw Error('휴지통의 이미지입니다.');
        if (!S.allowed.includes(meta.mimeType)) throw Error('지원하지 않는 이미지입니다.');
        if (Number(meta.size) > 10 * 1024 * 1024) throw Error('이미지가 너무 큽니다.');
        const r = await drive.request('files/' + enc(p.id) + '?alt=media&supportsAllDrives=true', { headers });
        const blob = new Blob([await r.arrayBuffer()], { type: meta.mimeType });
        try { await window.mdsOffline?.putImage(p.id, blob); } catch {}
        return blob;
      }
    } catch (e) {
      const cached = await window.mdsOffline?.getImage(p.id).catch(() => null);
      if (cached) return cached;
      // A shared image may still be readable with the public API key.
    }
    const cached = await window.mdsOffline?.getImage(p.id).catch(() => null);
    if (cached) return cached;
    return S.publicImage(p);
  }, () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (!document.body.classList.contains('printing')) editor.rerender();
    }, 30);
  });
  window.mdsPrepareImages = root => loader.prepare(root);

  document.addEventListener('mds-drive-change', () => {
    if (S.refs(editor.text()).length) editor.rerender();
  });
  // Rendering on every change above is harmless because successful images are cached.

  const choice = dialog('mds-image-choice', '이미지 저장');
  const choiceText = el('p');
  const choiceActions = el('div', 'drive-dialog-actions');
  choice.append(choiceText, choiceActions);
  let choiceResolve = null;
  function finishChoice(v) {
    const r = choiceResolve; choiceResolve = null;
    if (choice.open) choice.close();
    if (r) r(v);
  }
  choiceActions.append(
    button('취소', () => finishChoice(null)),
    button('링크로도 공개', () => finishChoice('public'), { id: 'mds-image-public' }),
    button('비공개로 저장', () => finishChoice('private'), { id: 'mds-image-private', cls: 'primary' })
  );
  choice.addEventListener('close', () => finishChoice(null));
  function askVisibility(count) {
    choiceText.textContent = '이미지 ' + count + '개를 Google Drive의 ‘MD Studio 이미지’ 폴더에 저장합니다. 비공개 이미지는 내 계정으로 로그인한 경우에만 보입니다. 링크로 공개하면 링크를 가진 모든 사람이 이미지를 볼 수 있습니다.';
    return new Promise(resolve => { choiceResolve = resolve; show(choice); });
  }

  async function permissions(id, resourceKey, ref) {
    const all = []; let token = '';
    do {
      const params = new URLSearchParams({
        supportsAllDrives: 'true', fields: 'nextPageToken,permissions(id,type,role,permissionDetails)'
      });
      if (token) params.set('pageToken', token);
      const data = await json('files/' + enc(id) + '/permissions?' + params, {
        headers: drive.resourceHeaders(id, resourceKey)
      }, ref);
      all.push(...(data.permissions || [])); token = data.nextPageToken || '';
    } while (token);
    return all;
  }
  async function isPublic(id, resourceKey, ref) {
    const ps = await permissions(id, resourceKey, ref);
    return ps.some(p => p.type === 'anyone');
  }
  async function makePublic(id, resourceKey, ref) {
    if (await isPublic(id, resourceKey, ref)) return;
    await json('files/' + enc(id) + '/permissions?supportsAllDrives=true&fields=id,type,role', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...drive.resourceHeaders(id, resourceKey) },
      body: JSON.stringify({ type: 'anyone', role: 'reader', allowFileDiscovery: false }),
      onUnauthorized: true
    });
  }
  T.permissions = permissions; T.isPublic = isPublic; T.makePublic = makePublic;

  async function imageFolder(cur) {
    const meta = await json('files/' + enc(cur.meta.id) + '?supportsAllDrives=true&fields=id,parents', {
      headers: drive.resourceHeaders(cur.meta.id, cur.resourceKey)
    });
    const parent = meta.parents?.[0] || '';
    const found = await list("trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='mdStudio' and value='images' }");
    const nearby = found.find(f => parent && f.parents?.includes(parent));
    if (nearby) return nearby;
    const create = async parents => {
      const body = { name: 'MD Studio 이미지', mimeType: drive.FOLDER, appProperties: { mdStudio: 'images' } };
      if (parents) body.parents = parents;
      return json('files?supportsAllDrives=true&fields=id,name,parents', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), onUnauthorized: true
      });
    };
    if (parent) {
      try { return await create([parent]); }
      catch (e) { if (![403, 404].includes(e.status)) throw e; }
    }
    const fallback = found.find(f => f.appFallback) || found[0];
    if (fallback) return fallback;
    return create(null);
  }

  function readData(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(Error('이미지를 읽지 못했습니다.'));
      r.readAsDataURL(file);
    });
  }
  function alt(file) {
    return String(file.name || '이미지').replace(/\.[^.]+$/, '').replace(/[\[\]\\\r\n()]/g, ' ').trim().slice(0, 80) || '이미지';
  }
  function insert(start, end, md, base, generation) {
    if (editor.snapshot().generation !== generation) return false;
    const now = editor.text();
    if (now !== base) {
      // Map the original selection through later edits when possible.
      let pre = 0;
      while (pre < base.length && pre < now.length && base[pre] === now[pre]) pre++;
      let suf = 0;
      while (suf < base.length - pre && suf < now.length - pre &&
             base[base.length - 1 - suf] === now[now.length - 1 - suf]) suf++;
      const delta = now.length - base.length;
      if (end <= pre) { /* unchanged before insertion */ }
      else if (start >= base.length - suf) { start += delta; end += delta; }
      else { start = end = Math.min(source.selectionEnd, now.length); }
    }
    const before = now.slice(0, start), after = now.slice(end);
    const lead = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    const trail = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    editor.apply(start, end, lead + md + trail);
    return true;
  }

  let chain = Promise.resolve();
  function handle(files) {
    chain = chain.then(() => process(files)).catch(fail);
    return chain;
  }
  async function process(files) {
    const cur = drive.current();
    if (cur?.readOnly) throw Error('읽기 전용 문서에는 이미지를 넣을 수 없습니다.');
    const generation = editor.snapshot().generation;
    const base = editor.text();
    const start = source.selectionStart, end = source.selectionEnd;
    for (const f of files) {
      if (!S.allowed.includes(f.type)) throw Error('PNG, JPEG, GIF, WebP 이미지만 넣을 수 있습니다.');
      if (f.size > 10 * 1024 * 1024) throw Error('10MB 이하의 이미지만 넣을 수 있습니다.');
    }
    const md = [];
    if (!cur) {
      const total = files.reduce((n, f) => n + f.size, 0);
      if (total > 1024 * 1024 && !confirm('이미지 크기가 ' + (total / 1024 / 1024).toFixed(1) + 'MB입니다. 이미지를 문서에 직접 포함하면 문서가 커지고 브라우저 저장 공간이 부족할 수 있습니다. 계속할까요?')) return;
      for (const f of files) md.push('![' + alt(f) + '](' + await readData(f) + ')');
    } else {
      sameAccount(cur);
      let visibility;
      const shared = await isPublic(cur.meta.id, cur.resourceKey, cur.ref);
      if (shared) visibility = 'public';
      else visibility = await askVisibility(files.length);
      if (!visibility) return;
      sameAccount(cur);
      notify('Google Drive에 이미지를 올리는 중…');
      const folder = await imageFolder(cur);
      let partialError = null;
      for (const f of files) {
        try {
          sameAccount(cur);
          const boundary = 'mds_' + crypto.randomUUID().replaceAll('-', '');
          const meta = {
            name: f.name || ('이미지-' + Date.now() + '.' + f.type.split('/')[1]),
            mimeType: f.type, parents: [folder.id], appProperties: { mdStudio: 'image' }
          };
          const body = new Blob([
            '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n',
            '--' + boundary + '\r\nContent-Type: ' + f.type + '\r\n\r\n',
            f, '\r\n--' + boundary + '--\r\n'
          ]);
          const saved = await json(drive.UPLOAD + '?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,resourceKey', {
            method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
            body, onUnauthorized: true
          });
          try { await window.mdsOffline?.putImage(saved.id, f); } catch {}
          if (visibility === 'public') {
            try { await makePublic(saved.id, saved.resourceKey || ''); }
            catch (e) { partialError = Error('이미지는 저장했지만 공개하지 못했습니다. ' + e.message); }
          }
          md.push('![' + alt(f) + '](' + S.markdownUrl(saved) + ')');
        } catch (e) { partialError = e; break; }
      }
      if (md.length && !insert(start, end, md.join('\n\n'), base, generation)) {
        notify('다른 문서로 이동하여 이미지를 삽입하지 않았습니다. 이미지는 Google Drive에 저장되어 있습니다.', true);
        return;
      }
      if (partialError) throw partialError;
      notify('이미지를 Google Drive에 저장하고 문서에 넣었습니다.');
      return;
    }
    if (!insert(start, end, md.join('\n\n'), base, generation)) {
      notify('다른 문서로 이동하여 이미지를 삽입하지 않았습니다.', true);
      return;
    }
    const size = new TextEncoder().encode(editor.text()).length;
    if (size > drive.MAX) notify('문서가 5MB를 넘었습니다. Google Drive에는 5MB 이하 문서만 저장할 수 있습니다.', true);
    else notify('이미지를 문서에 포함했습니다.');
  }

  document.addEventListener('paste', e => {
    if (e.target !== source) return;
    const dt = e.clipboardData;
    if (!dt) return;
    let files = [...(dt.files || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length) files = [...(dt.items || [])].filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    handle(files);
  });
  window.addEventListener('drop', e => {
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length || !files.every(f => f.type.startsWith('image/'))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const hint = $('drop-hint'); if (hint) hint.hidden = true;
    if (document.querySelector('dialog[open]') || window.mdsDrive?.modalOpen()) return;
    handle(files);
  }, true);

  const input = el('input'); input.type = 'file'; input.accept = S.allowed.join(','); input.multiple = true; input.hidden = true; input.id = 'mds-image-input';
  document.body.append(input);
  let savedSelection = null;
  input.addEventListener('change', () => {
    const files = [...input.files]; input.value = '';
    if (!files.length) return;
    if (savedSelection && savedSelection.generation === editor.snapshot().generation)
      source.setSelectionRange(savedSelection.start, savedSelection.end);
    handle(files);
  });
  T.insertImages = () => {
    drive.closePanel();
    savedSelection = { generation: editor.snapshot().generation, start: source.selectionStart, end: source.selectionEnd };
    input.click();
  };
  T.images = loader;

  document.addEventListener('mds-drive-logout', () => {
    loader.clear();
    editor.rerender();
  });
})();

