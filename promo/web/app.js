// MD Studio web: minimal, client-side only. Files stay in the browser unless the user chooses Google Drive.
(() => {
  const $ = id => document.getElementById(id);
  const source = $('source'), paper = $('paper'), preview = $('pane-preview'), panes = document.querySelector('.web-panes');
  const LEGACY = 'mdstudio-web:v1';
  const DRAFT = 'mdstudio-web:v2:draft:';
  const SESSION = 'mdstudio-web:v2:session';
  const drafts = $('drafts'), status = $('save-state');
  const A4_PX = 210 * 96 / 25.4;
  const pages = window.mdsSetupPages(preview);
  let fileName = '';
  let mode = 'split';
  let saveTimer, renderTimer, openRequest = 0;
  let activeKey = '', revision = '', edited = false, pending = false;
  let copyOnEdit = false;
  let generation = 0;
  const notifyDrive = type => document.dispatchEvent(new Event(type));

  const cleaner = DOMPurify(window);
  cleaner.addHook('uponSanitizeAttribute', (_, attr) => {
    if (attr.attrName === 'src' && !/^(?:data:image\/(?:png|jpe?g|gif|webp);|https:\/\/)/i.test(attr.attrValue)) attr.keepAttr = false;
    if (attr.attrName === 'href' && !/^(?:https?:\/\/|mailto:|#)/i.test(attr.attrValue)) attr.keepAttr = false;
  });
  const sanitize = html => cleaner.sanitize(html, {
    ALLOWED_TAGS: 'p br hr div span a img h1 h2 h3 h4 h5 h6 blockquote pre code em strong b i u mark del s sup sub ins strike ol ul li table colgroup col thead tbody tfoot tr td th'.split(' '),
    ALLOWED_ATTR: 'alt align checked class colspan data-language data-task data-task-checked height href lang rowspan src start title width'.split(' '),
    ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false
  });

  const live = text => { $('live').textContent = text; };
  const setName = name => { fileName = name || ''; $('doc-name').textContent = fileName || '새 문서'; document.title = (fileName ? fileName + ' · ' : '') + '웹에서 바로 쓰기 · MD Studio'; };

  // Fit the A4 sheet to the preview width on narrow screens.
  function fitZoom() {
    const avail = preview.clientWidth - 24;
    const zoom = avail > 0 ? Math.min(1, avail / A4_PX) : 1;
    preview.style.setProperty('--pg-zoom', String(Math.max(0.3, zoom)));
    paper.style.setProperty('--pg-zoom', String(Math.max(0.3, zoom)));
  }

  function render() {
    paper.innerHTML = sanitize(window.mdsRender(source.value));
    if (window.mdsPrepareImages) window.mdsPrepareImages(paper);
    for (const a of paper.querySelectorAll('a[href]')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    for (const item of [...paper.children]) {
      if (item.tagName === 'P' && item.textContent.trim().replaceAll('\\', '') === '[[page-break]]') { item.className = 'mds-break'; item.dataset.break = '1'; }
    }
    fitZoom();
    const n = pages.refresh();
    $('page-state').textContent = 'A4 ' + n + '쪽';
  }
  function scheduleRender() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 120); }

  // The tab remembers only which draft to display. A view change must never
  // write document text shared with another tab.
  function remember() {
    try { sessionStorage.setItem(SESSION, JSON.stringify({ key: activeKey, mode, copyOnEdit })); }
    catch { /* Local drafts are still accessible from the picker. */ }
  }
  function readDraft(key) {
    if (typeof key !== 'string' || (key !== LEGACY && !key.startsWith(DRAFT))) return null;
    try {
      const doc = JSON.parse(localStorage.getItem(key));
      if (typeof doc?.text !== 'string') return null;
      if (key === LEGACY && !doc.name && (!doc.text || doc.text === '# 새 문서\n\nMD 파일을 열거나 끌어다 놓으세요. **샘플 열기**로 예제 문서를 볼 수도 있습니다.\n')) return null;
      return { key, text: doc.text, name: typeof doc.name === 'string' ? doc.name : '',
        edited: key === LEGACY || !!doc.edited, revision: doc.revision, time: Number(doc.time) || 0 };
    } catch { return null; }
  }
  function save() {
    clearTimeout(saveTimer);
    if (!pending) return true;
    try {
      // A reopened copy, duplicate tab, or stale editor gets its own key.
      const reuse = activeKey && !copyOnEdit && readDraft(activeKey)?.revision === revision;
      const key = reuse ? activeKey : DRAFT + crypto.randomUUID();
      const record = { text: source.value, name: fileName, edited, time: Date.now(), revision: crypto.randomUUID() };
      localStorage.setItem(key, JSON.stringify(record));
      activeKey = key;
      revision = record.revision;
      pending = copyOnEdit = false;
      remember();
      notifyDrive('mds-local-saved');
      status.textContent = '브라우저에 자동 저장됨';
      status.removeAttribute('data-failed');
      return true;
    } catch {
      // Keep the previous successful draft and retry on the next edit or exit.
      status.textContent = '자동 저장 실패 · MD 저장을 눌러 주세요';
      status.setAttribute('data-failed', '');
      return false;
    }
  }
  function scheduleSave() {
    edited = pending = true;
    status.textContent = '저장 중…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 200);
  }
  function confirmSwitch(action) {
    const stored = save();
    if (!edited) return true;
    const message = stored ? '지금 작성한 문서는 ‘초안’에서 다시 열 수 있습니다.'
      : '자동 저장에 실패했습니다. 계속하면 최근 변경 내용이 사라집니다. 보관하려면 취소 후 ‘MD 저장’을 누르세요.';
    return confirm(message + '\n\n' + action);
  }
  function setText(text, name) {
    notifyDrive('mds-before-switch');
    ++generation;
    ++openRequest;
    activeKey = revision = '';
    pending = !!text || !!name;
    edited = copyOnEdit = false;
    source.value = text;
    setName(name);
    status.textContent = '브라우저에 자동 저장';
    status.removeAttribute('data-failed');
    setMode('split', true);
    save();
    render();
  }

  function displayDraft(doc, copy) {
    notifyDrive('mds-before-switch');
    ++generation;
    ++openRequest;
    activeKey = doc.key;
    revision = doc.revision;
    copyOnEdit = copy || activeKey === LEGACY;
    edited = doc.edited;
    pending = false;
    source.value = doc.text;
    setName(doc.name);
    status.removeAttribute('data-failed');
    status.textContent = '저장된 초안 불러옴';
  }
  function restoreSession() {
    let session;
    try { session = JSON.parse(sessionStorage.getItem(SESSION)); } catch {}
    let doc = readDraft(session?.key);
    // Keep v1 intact. Offer it on first launch and in the drafts list.
    if (!session) {
      try {
        if (!localStorage.getItem(LEGACY + ':seen')) {
          doc = readDraft(LEGACY);
          if (doc) localStorage.setItem(LEGACY + ':seen', '1');
        }
      } catch {}
    }
    // Opening a link in a new tab may clone sessionStorage from its opener.
    if (doc) displayDraft(doc, session?.copyOnEdit || performance.getEntriesByType('navigation')[0]?.type !== 'reload');
    setMode(doc && session?.mode === 'view' ? 'view' : 'split');
  }

  function listDrafts() {
    const list = $('draft-list');
    list.replaceChildren();
    let docs;
    try {
      docs = Object.keys(localStorage).map(readDraft).filter(Boolean).sort((a,b) => b.time - a.time);
    } catch {
      list.textContent = '이 브라우저에서 저장소를 사용할 수 없습니다. MD 저장으로 문서를 내려받으세요.';
      return;
    }
    if (!docs.length) list.textContent = '저장된 초안이 없습니다.';
    for (const doc of docs) {
      const row = document.createElement('div');
      row.className = 'draft-row';
      const open = document.createElement('button');
      open.className = 'wb draft-open';
      open.disabled = doc.key === activeKey;
      const name = document.createElement('strong');
      name.textContent = (doc.name || '새 문서') + (open.disabled ? ' · 현재 문서' : '');
      const snippet = document.createElement('span');
      snippet.textContent = doc.text.slice(0, 100).trim() || '빈 문서';
      const time = document.createElement('small');
      time.textContent = doc.time ? new Date(doc.time).toLocaleString('ko-KR') : '이전 버전 초안';
      open.append(name, snippet, time);
      open.onclick = () => {
        if (!confirmSwitch('선택한 초안의 사본을 열까요?')) return;
        drafts.close();
        displayDraft(doc, true);
        setMode('split', true);
        render();
      };
      row.append(open);
      if (!open.disabled) {
        const remove = document.createElement('button');
        remove.className = 'wb';
        remove.textContent = '삭제';
        remove.onclick = () => {
          if (!confirm('‘' + name.textContent + '’ 초안을 삭제할까요? 삭제하면 복구할 수 없습니다.')) return;
          const latest = readDraft(doc.key);
          if (!latest || latest.revision !== doc.revision || latest.text !== doc.text) {
            alert('다른 탭에서 초안이 변경되었습니다. 목록을 다시 확인해 주세요.');
          } else {
            try { localStorage.removeItem(doc.key); save(); }
            catch { alert('초안을 삭제하지 못했습니다.'); }
          }
          listDrafts();
        };
        row.append(remove);
      }
      list.append(row);
    }
  }

  function setMode(next, focus) {
    mode = next === 'split' ? 'split' : 'view';
    document.body.dataset.mode = mode;
    $('btn-split').setAttribute('aria-pressed', String(mode === 'split'));
    $('btn-view').setAttribute('aria-pressed', String(mode === 'view'));
    if (mode === 'split') setTab('source');
    requestAnimationFrame(() => { fitZoom(); pages.refresh(); $('page-state').textContent = 'A4 ' + pages.pages() + '쪽'; if (focus && mode === 'split') source.focus(); });
    remember();
  }
  function setTab(tab) {
    panes.dataset.tab = tab;
    $('tab-source').setAttribute('aria-selected', String(tab === 'source'));
    $('tab-preview').setAttribute('aria-selected', String(tab === 'preview'));
    if (tab === 'preview') requestAnimationFrame(() => { render(); });
  }

  async function openFile(file) {
    if (!file) return;
    if (!/\.(md|markdown|mdown|txt)$/i.test(file.name) && !/^text\//.test(file.type)) { live('마크다운(.md) 파일만 열 수 있습니다.'); alert('마크다운(.md) 파일만 열 수 있습니다.'); return; }
    const request = ++openRequest;
    try {
      const text = await file.text();
      if (request !== openRequest || !confirmSwitch('선택한 파일을 열까요?')) return;
      setText(text.replace(/^\uFEFF/, ''), file.name);
      live(file.name + ' 파일을 열었습니다.');
    } catch { alert('파일을 읽지 못했습니다.'); }
  }

  async function openSample() {
    const request = ++openRequest;
    try {
      const res = await fetch('/samples/md-studio-sample.md', { cache: 'no-cache' });
      if (!res.ok) throw Error(String(res.status));
      const text = await res.text();
      if (request !== openRequest || !confirmSwitch('샘플 문서를 열까요?')) return;
      setText(text, 'md-studio-sample.md');
      live('샘플 문서를 열었습니다.');
    } catch { alert('샘플 문서를 불러오지 못했습니다.'); }
  }

  function downloadMd() {
    const blob = new Blob([source.value], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName && /\.md$/i.test(fileName) ? fileName : (fileName ? fileName.replace(/\.[^.]*$/, '') + '.md' : '문서.md');
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function newDoc() {
    if (confirmSwitch('새 문서를 만들까요?')) setText('', '');
  }

  // Print: lay the document out exactly as the desktop print output (no page-view spacers),
  // and move it to the body so the print CSS (#paper only) applies.
  let placeholder = null;
  function beforePrint() {
    clearTimeout(renderTimer);
    paper.innerHTML = sanitize(window.mdsRender(source.value));
    if (window.mdsPrepareImages) window.mdsPrepareImages(paper);
    for (const item of [...paper.children]) {
      if (item.tagName === 'P' && item.textContent.trim().replaceAll('\\', '') === '[[page-break]]') { item.className = 'mds-break'; item.replaceChildren(); }
    }
    pages.preparePrint();
    placeholder = document.createComment('paper');
    paper.replaceWith(placeholder);
    document.body.append(paper);
  }
  function afterPrint() {
    if (placeholder) { placeholder.replaceWith(paper); placeholder = null; }
    render();
  }

  // Wiring
  $('btn-open').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', e => { openFile(e.target.files[0]); e.target.value = ''; });
  $('btn-sample').addEventListener('click', openSample);
  $('btn-drafts').addEventListener('click', () => {
    ++openRequest;
    save();
    listDrafts();
    drafts.showModal();
  });
  $('btn-new').addEventListener('click', newDoc);
  $('btn-save').addEventListener('click', downloadMd);
  $('btn-print').addEventListener('click', () => window.print());
  $('btn-split').addEventListener('click', () => setMode('split', true));
  $('btn-view').addEventListener('click', () => setMode('view'));
  $('tab-source').addEventListener('click', () => setTab('source'));
  $('tab-preview').addEventListener('click', () => setTab('preview'));
  source.addEventListener('input', () => { scheduleRender(); scheduleSave(); notifyDrive('mds-edit'); });
  document.addEventListener('keydown', e => {
    if (drafts.open || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); if (!window.mdsDrive?.saveShortcut()) downloadMd(); return; }
    else if (k === 'o') { e.preventDefault(); if (!window.mdsDrive?.modalOpen()) $('file').click(); }
    else if (k === 'n') { e.preventDefault(); if (!window.mdsDrive?.modalOpen()) newDoc(); }
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; $('drop-hint').hidden = false; } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('drop-hint').hidden = true; });
  window.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('drop-hint').hidden = true; if (!drafts.open && !window.mdsDrive?.modalOpen()) openFile(e.dataTransfer?.files?.[0]); });

  window.addEventListener('beforeprint', beforePrint);
  window.addEventListener('afterprint', afterPrint);
  let resizeTimer;
  new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { fitZoom(); const n = pages.refresh(); $('page-state').textContent = 'A4 ' + n + '쪽'; }, 80); }).observe(preview);

  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  window.addEventListener('pagehide', save);
  window.addEventListener('beforeunload', e => {
    if (!save() && edited) { e.preventDefault(); e.returnValue = true; }
  });
  restoreSession();
  document.fonts.ready.then(render);
  render();
  window.mdsWeb = { pages: () => pages.pages(), render };
  window.mdsEditor = {
    text: () => source.value,
    name: () => fileName,
    draftKey: () => activeKey,
    edited: () => edited,
    snapshot: () => ({ generation, request: openRequest, text: source.value }),
    replace: setText,
    rename(name) { setName(name); pending = true; save(); },
    saveLocal: save,
    preserve() { pending = true; return save(); },
    confirmSwitch,
    live,
    rerender: render,
    apply(start, end, value) {
      const next = source.value.slice(0, start) + value + source.value.slice(end);
      let ok = false;
      const previousFocus = document.activeElement;
      try {
        source.focus({ preventScroll: true });
        source.setSelectionRange(start, end);
        if (value) ok = document.execCommand('insertText', false, value);
        else if (start !== end) ok = document.execCommand('delete');
      } catch {}
      if (!ok && source.value !== next) {
        source.setRangeText(value, start, end, 'end');
        source.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (source.value !== next) {
        // Keep the editor consistent if the browser normalized the insertion.
        source.value = next;
        source.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (previousFocus && previousFocus !== source && previousFocus.isConnected && document.querySelector('dialog[open]'))
        previousFocus.focus({ preventScroll: true });
      render();
      return true;
    },
    restoreOffline(text, name) {
      setText(text, name);
    },
    hasSession() {
      try {
        const s = JSON.parse(sessionStorage.getItem(SESSION));
        return !!(s && readDraft(s.key));
      } catch { return false; }
    }
  };
})();
