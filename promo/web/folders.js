// MD Studio web: Drive folder sidebar.
(() => {
  const T = window.mdsTools; if (!T) return;
  const { editor, drive, el, button, notify, fail, enc, json, list, q } = T;
  const side = el('aside', 'mds-sidebar'); side.id = 'mds-sidebar'; side.hidden = true;
  side.setAttribute('aria-label', 'Drive 폴더');
  const head = el('div', 'drive-heading');
  const tools = el('div', 'mds-row');
  const refreshBtn = button('폴더 새로고침', () => refresh(), { icon: 'refresh', id: 'mds-folder-refresh' });
  tools.append(refreshBtn, button('폴더 사이드바 닫기', () => setOpen(false), { icon: 'close' }));
  head.append(el('h2', '', '폴더'), tools);
  const body = el('div', 'mds-sidebar-body');
  side.append(head, body);
  const panes = document.querySelector('.web-panes');
  const workspace = el('div', 'mds-workspace');
  panes.before(workspace);
  workspace.append(side, panes);

  const toggle = button('Drive 폴더 사이드바', () => setOpen(side.hidden), { icon: 'folder', id: 'btn-folders' });
  toggle.setAttribute('aria-controls', 'mds-sidebar'); toggle.setAttribute('aria-expanded', 'false');
  T.folderToggle = toggle;

  let seq = 0, homePromise = null, lastAccount = '';
  const expanded = new Set();

  const accountId = () => {
    const a = drive.account();
    return a ? String(a.permissionId || a.emailAddress || '') : '';
  };
  const addedKey = () => 'mdstudio-web:drive:folders:' + accountId();
  function added() {
    if (!accountId()) return [];
    try {
      const a = JSON.parse(localStorage.getItem(addedKey()) || '[]');
      return Array.isArray(a) ? a.filter(x => x && T.validId(x.id)) : [];
    } catch { return []; }
  }
  function storeAdded(a) {
    try { localStorage.setItem(addedKey(), JSON.stringify(a.slice(0, 20))); } catch {}
  }

  function setOpen(on) {
    side.hidden = !on;
    document.body.classList.toggle('mds-sidebar-open', on);
    toggle.setAttribute('aria-expanded', String(on));
    try { localStorage.setItem('mdstudio-web:sidebar', on ? '1' : '0'); } catch {}
    if (on) { drive.closePanel(); refresh(); }
  }

  async function home() {
    const account = accountId();
    if (homePromise && homePromise.account === account) return homePromise.promise;
    const promise = (async () => {
      const found = await list("trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='mdStudio' and value='home' }");
      if (found.length) return found[0];
      if (account !== accountId()) throw Error('Google 계정이 변경되었습니다.');
      return json('files?supportsAllDrives=true&fields=id,name,mimeType', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'MD Studio', mimeType: drive.FOLDER, appProperties: { mdStudio: 'home' } }),
        onUnauthorized: true
      });
    })();
    homePromise = { account, promise };
    try { return await promise; }
    catch (e) { if (homePromise?.promise === promise) homePromise = null; throw e; }
  }

  async function openFile(f) {
    try {
      const c = drive.current();
      if (c?.meta.id === f.id) {
        if (matchMedia('(max-width:760px)').matches) setOpen(false);
        return;
      }
      if ((c && c.dirty) || (document.getElementById('drive-state').textContent === 'Drive 저장 전' && !document.getElementById('drive-state').hidden && editor.text())) {
        if (c && c.dirty && drive.signedIn() && navigator.onLine) {
          const ok = await drive.save();
          if (!ok && !confirm('Drive에 저장하지 못한 변경 내용이 있습니다. 브라우저 초안에 보관하고 다른 파일을 열까요?')) return;
        } else if (!confirm('Drive에 저장되지 않은 변경 내용이 있습니다. 브라우저 초안에 보관하고 다른 파일을 열까요?')) return;
      }
      await drive.open(f.id, f.resourceKey || null);
      if (matchMedia('(max-width:760px)').matches && drive.current()?.meta.id === f.id) setOpen(false);
    } catch (e) { fail(e); }
  }

  function folderNode(f, options = {}) {
    const details = el('details', 'mds-tree-folder');
    const summary = el('summary');
    summary.append(T.icon('folder'), el('span', '', options.label || f.name || '폴더'));
    details.append(summary);
    const children = el('div', 'mds-tree-children');
    details.append(children);
    let loaded = false;
    const key = (options.section || '') + ':' + f.id;
    async function load() {
      if (loaded) return;
      loaded = true;
      children.replaceChildren(el('p', 'drive-muted', '불러오는 중…'));
      const account = accountId();
      try {
        const items = await list("'" + q(f.id) + "' in parents and trashed=false");
        if (account !== accountId()) return;
        children.replaceChildren();
        const folders = items.filter(x => x.mimeType === drive.FOLDER && x.appProperties?.mdStudio !== 'images' && x.name !== 'MD Studio 이미지');
        const files = items.filter(x => x.mimeType !== drive.FOLDER && drive.supported(x));
        for (const sub of folders) children.append(folderNode(sub, { section: key }));
        for (const file of files) {
          const b = button(file.name, () => openFile(file), { leading: 'file', cls: 'mds-tree-file' });
          b.title = file.name; b.dataset.fileId = file.id;
          if (drive.current()?.meta.id === file.id) b.setAttribute('aria-current', 'true');
          children.append(b);
        }
        if (!folders.length && !files.length) {
          children.append(el('p', 'drive-muted mds-empty', 'MD Studio에서 볼 수 있는 마크다운 파일이 없습니다. Google 권한상 MD Studio에서 만들었거나 선택한 파일만 표시됩니다.'));
        }
      } catch (e) {
        loaded = false;
        children.replaceChildren(el('p', 'drive-error', e.message));
      }
    }
    details.addEventListener('toggle', () => {
      if (details.open) { expanded.add(key); load(); }
      else expanded.delete(key);
    });
    if (f.id !== driveFolderPlaceholder && (options.open || expanded.has(key))) {
      details.open = true; load();
    }
    return details;
  }
  const driveFolderPlaceholder = null;

  async function refresh() {
    if (side.hidden) return;
    const my = ++seq;
    body.replaceChildren();
    const account = accountId();
    if (account !== lastAccount) { expanded.clear(); lastAccount = account; }
    if (!drive.signedIn()) {
      body.append(
        el('p', 'drive-muted', 'Google 로그인하면 내 Drive의 폴더와 마크다운 파일을 볼 수 있습니다.'),
        button('Google 로그인', () => drive.login(), { cls: 'primary' })
      );
      return;
    }
    if (!navigator.onLine) {
      body.append(el('p', 'drive-muted', '오프라인에서는 폴더 목록을 불러올 수 없습니다. 마지막 문서는 계속 편집할 수 있습니다.'));
      return;
    }
    const actions = el('div', 'mds-sidebar-actions');
    const addFolder = button('Picker로 폴더 추가', async () => {
      try {
        const d = await drive.pick('folder');
        if (!d) return;
        storeAdded([{ id: d.id, name: d.name || '선택한 폴더', resourceKey: d.resourceKey || '' }, ...added().filter(x => x.id !== d.id)]);
        refresh();
      } catch (e) { fail(e); }
    }, { id: 'mds-folder-add' });
    const addFile = button('Picker로 파일 추가', async () => {
      try { await drive.openPicked(await drive.pick('file')); refresh(); }
      catch (e) { fail(e); }
    }, { id: 'mds-folder-file' });
    actions.append(addFolder, addFile);
    body.append(actions);
    const status = el('p', 'drive-muted', '폴더를 불러오는 중…');
    body.append(status);

    try {
      const c = drive.current();
      const h = await home();
      if (my !== seq) return;
      let parent = null;
      if (c) {
        try {
          const m = await json('files/' + enc(c.meta.id) + '?supportsAllDrives=true&fields=id,parents', {
            headers: drive.resourceHeaders(c.meta.id, c.resourceKey)
          });
          if (m.parents?.[0]) {
            const pid = m.parents[0];
            try {
              parent = await json('files/' + enc(pid) + '?supportsAllDrives=true&fields=id,name,mimeType');
            } catch (e) {
              if (![403, 404].includes(e.status)) throw e;
              parent = { id: pid, name: '현재 문서의 폴더' };
            }
          }
        } catch (e) {
          if (![403, 404].includes(e.status)) throw e;
        }
      }
      if (my !== seq) return;
      status.remove();
      if (parent) {
        body.append(el('div', 'mds-sidebar-label', '현재 문서'));
        body.append(folderNode(parent, { open: true, section: 'current' }));
      }
      const homeHead = el('div', 'mds-sidebar-label mds-row');
      homeHead.append(el('span', '', '내 작업 공간'));
      body.append(homeHead);
      const homeNode = folderNode(h, { open: true, section: 'home' });
      body.append(homeNode);
      const create = button('MD Studio 폴더에 새 문서', () => {
        try { drive.newInFolder({ id: h.id, name: h.name || 'MD Studio', resourceKey: '' }); }
        catch (e) { fail(e); }
      }, { leading: 'plus', id: 'mds-folder-new' });
      body.append(create);

      const extra = added().filter(f => f.id !== h.id && f.id !== parent?.id);
      if (extra.length) {
        body.append(el('div', 'mds-sidebar-label', '추가한 폴더'));
        for (const f of extra) {
          const row = el('div', 'mds-added-folder');
          row.append(folderNode(f, { open: true, section: 'added' }));
          row.append(button(f.name + ' 목록에서 제거', () => {
            storeAdded(added().filter(x => x.id !== f.id)); refresh();
          }, { icon: 'close' }));
          body.append(row);
        }
      }
      body.append(el('p', 'drive-muted mds-sidebar-note', 'MD Studio는 Google Drive에서 이 앱으로 만들거나 선택한 파일만 볼 수 있습니다. 다른 파일은 위의 Picker로 폴더/파일 추가를 눌러 선택하세요.'));
    } catch (e) {
      if (my === seq) {
        status.textContent = e.message;
        status.classList.add('drive-error');
      }
    }
  }

  document.addEventListener('mds-drive-change', () => { if (!side.hidden) refresh(); });
  document.addEventListener('mds-drive-logout', () => {
    // Added-folder lists are removed together with other per-account Drive data.
    try {
      if (lastAccount) localStorage.removeItem('mdstudio-web:drive:folders:' + lastAccount);
    } catch {}
    homePromise = null; expanded.clear(); lastAccount = '';
    if (!side.hidden) refresh();
  });
  window.addEventListener('online', () => { if (!side.hidden) refresh(); });
  side.addEventListener('keydown', e => {
    if (e.key === 'Escape') { setOpen(false); toggle.focus(); }
  });

  // Start collapsed on every visit so the editor keeps its initial appearance.
  void notify;
})();
