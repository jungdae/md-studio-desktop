// MD Studio web: offline document storage and installable PWA.
(() => {
  const T = window.mdsTools; if (!T) return;
  const { editor, drive, button, notify } = T;
  let dbPromise = null;
  function db() {
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(Error('IndexedDB unavailable')); return; }
      const r = indexedDB.open('mdstudio-web-offline', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('docs');
        r.result.createObjectStore('images');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return dbPromise;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      const r = fn(s);
      if (r) r.onsuccess = () => { result = r.result; };
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  let ready = false, timer = null, restoring = false, lastSerialized = '';
  let suppressed = false;

  function snapshot() {
    const text = editor.text(), name = editor.name();
    const c = drive.current();
    return {
      text, name, time: Date.now(),
      link: c ? {
        meta: c.meta, account: c.account, saved: c.saved,
        bom: c.bom, crlf: c.crlf, readOnly: c.readOnly,
        resourceKey: c.resourceKey
      } : null
    };
  }
  async function flush() {
    clearTimeout(timer); timer = null;
    if (!ready || restoring) return;
    const rec = snapshot();
    if (suppressed) return;
    const serialized = JSON.stringify({ text: rec.text, name: rec.name, link: rec.link });
    if (serialized === lastSerialized) return;
    lastSerialized = serialized;
    try {
      // Keep the previous unsynced Drive document as a separate offline record.
      const d = await db();
      await new Promise((resolve, reject) => {
        const t = d.transaction('docs', 'readwrite');
        const s = t.objectStore('docs');
        const get = s.get('last');
        get.onsuccess = () => {
          const old = get.result;
          if (old?.link && old.link.saved !== old.text) {
            const oldKey = 'pending:' + (old.link.account?.permissionId || old.link.account?.emailAddress || '') + ':' + old.link.meta.id;
            s.put(old, oldKey);
          }
          if (rec.link) {
            const key = 'pending:' + (rec.link.account?.permissionId || rec.link.account?.emailAddress || '') + ':' + rec.link.meta.id;
            if (rec.link.saved === rec.text) s.delete(key);
            else s.put(rec, key);
          }
          s.put(rec, 'last');
        };
        t.oncomplete = resolve;
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      });
    } catch {
      lastSerialized = '';
    }
  }
  function capture() {
    if (!ready || restoring) return;
    clearTimeout(timer);
    timer = setTimeout(flush, 150);
  }

  window.mdsOffline = {
    capture, flush,
    putImage: (id, blob) => tx('images', 'readwrite', s => s.put(blob, id)),
    getImage: id => tx('images', 'readonly', s => s.get(id)),
    getLast: () => tx('docs', 'readonly', s => s.get('last'))
  };

  async function init() {
    try {
      const start = editor.snapshot();
      const rec = await tx('docs', 'readonly', s => s.get('last'));
      const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
      const launch = !document.getElementById('drive-launch').hidden;
      const fresh = !editor.hasSession() && !start.text && !editor.name();
      const unsynced = !!(rec?.link && rec.link.saved !== rec.text);
      if (rec && fresh && !launch && !drive.current() &&
          (!navigator.onLine || standalone || unsynced) &&
          editor.snapshot().generation === start.generation) {
        restoring = true;
        try { drive.restoreOffline(rec); }
        finally { restoring = false; }
        editor.rerender();
      }
    } catch {}
    ready = true;
    // Do not replace a stored document merely because a blank new tab was opened.
    const current = snapshot();
    if (current.text || current.name || current.link) capture();
  }

  // After switching documents, persist the resulting document state.
  document.addEventListener('mds-before-switch', () => {
    // Flush is deferred so that it records the completed switch.
    capture();
  });
  document.addEventListener('mds-edit', () => {
    suppressed = false; capture();
  });
  document.addEventListener('mds-local-saved', () => {
    suppressed = false; capture();
  });
  document.addEventListener('mds-drive-change', () => {
    if (drive.current()) suppressed = false;
    capture();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);

  document.addEventListener('mds-drive-logout', async () => {
    clearTimeout(timer);
    suppressed = true;
    lastSerialized = '';
    try {
      await Promise.all([
        tx('docs', 'readwrite', s => s.clear()),
        tx('images', 'readwrite', s => s.clear())
      ]);
    } catch {}
  });

  // Offer recovery if another offline edit is still pending and is not the current document.
  async function showPending() {
    if (!ready || !drive.signedIn() || !navigator.onLine) return;
    try {
      const d = await db();
      const entries = await new Promise((resolve, reject) => {
        const t = d.transaction('docs', 'readonly');
        const s = t.objectStore('docs');
        const out = [];
        const r = s.openCursor();
        r.onsuccess = () => {
          const cur = r.result;
          if (cur) { if (String(cur.key).startsWith('pending:')) out.push({ key: cur.key, value: cur.value }); cur.continue(); }
        };
        t.oncomplete = () => resolve(out);
        t.onerror = () => reject(t.error);
      });
      const a = drive.account();
      const current = drive.current();
      // Synchronize pending documents that are no longer open only through the existing
      // conflict-aware save path: reopen is offered to avoid bypassing conflict checks.
      const pending = entries.filter(e => {
        const l = e.value?.link;
        if (!l || l.saved === e.value.text) return false;
        if (current?.meta.id === l.meta.id) return false;
        return a && (l.account?.permissionId ? l.account.permissionId === a.permissionId : l.account?.emailAddress === a.emailAddress);
      });
      updatePending(pending);
    } catch {}
  }

  const bar = T.el('div', 'drive-notice mds-offline');
  bar.id = 'mds-offline'; bar.hidden = true; bar.setAttribute('role', 'status');
  const barText = T.el('span');
  const pendingBtn = button('이전 문서 복구', () => {}, { id: 'mds-offline-recover' });
  bar.append(barText, pendingBtn);
  document.querySelector('.web-tabs').before(bar);
  let pendingItems = [];

  function updatePending(items) {
    pendingItems = items;
    renderBar();
  }
  function renderBar() {
    if (!navigator.onLine) {
      bar.hidden = false;
      barText.textContent = '오프라인입니다. 작성한 내용은 이 브라우저에 보관되며, 다시 연결되면 Drive에 저장합니다.';
      pendingBtn.hidden = true;
    } else if (pendingItems.length && drive.signedIn()) {
      bar.hidden = false;
      const item = pendingItems[0];
      barText.textContent = '동기화되지 않은 문서가 있습니다: ' + (item.value.name || '새 문서');
      pendingBtn.hidden = false;
      pendingBtn.onclick = async () => {
        if (!editor.confirmSwitch('동기화되지 않은 문서를 복구할까요?')) return;
        const rec = item.value;
        await flush();
        try {
          // Opening the current Drive document would replace local content; restore the stored
          // baseline instead, then let the normal save perform the conflict check.
          drive.restoreOffline(rec);
        } catch (e) { notify(e.message, true); return; }
        pendingItems = pendingItems.slice(1);
        renderBar();
      };
    } else bar.hidden = true;
  }

  const status = T.el('span', 'mds-net'); status.id = 'mds-network';
  document.querySelector('.web-meta').prepend(status);
  function network() {
    status.textContent = navigator.onLine ? '' : '오프라인 · ';
  }
  window.addEventListener('online', () => { network(); renderBar(); setTimeout(showPending, 300); });
  window.addEventListener('offline', () => { network(); renderBar(); flush(); });
  document.addEventListener('mds-drive-change', () => { showPending(); });

  // Synchronize a restored document when the user reconnects; drive.login already does this.
  let installEvent = null;
  const install = button('MD Studio 앱 설치', async () => {
    if (!installEvent) return;
    const e = installEvent; installEvent = null;
    install.hidden = true; install2.hidden = true;
    try { await e.prompt(); await e.userChoice; } catch {}
  }, { icon: 'install', id: 'btn-install' });
  const install2 = button('앱으로 설치', () => install.click(), { leading: 'install', id: 'drive-install' });
  install.hidden = install2.hidden = true;
  document.querySelector('#drive-panel .drive-privacy').before(install2);
  T.install = install;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); installEvent = e;
    install.hidden = false; install2.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null; install.hidden = install2.hidden = true;
    notify('MD Studio를 설치했습니다.');
  });

  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/web/sw.js', { scope: '/web/', updateViaCache: 'none' })
        .catch(() => { /* The editor remains available online. */ });
    });
  }

  network();
  T.offlineReady = init();
})();
