// MD Studio web: minimal, client-side only. Files are read and saved in the browser and never uploaded.
(() => {
  const $ = id => document.getElementById(id);
  const source = $('source'), paper = $('paper'), preview = $('pane-preview'), panes = document.querySelector('.web-panes');
  const KEY = 'mdstudio-web:v1';
  const A4_PX = 210 * 96 / 25.4;
  const pages = window.mdsSetupPages(preview);
  let fileName = '';
  let mode = 'view';
  let saveTimer, renderTimer;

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
    for (const a of paper.querySelectorAll('a[href]')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    for (const item of [...paper.children]) {
      if (item.tagName === 'P' && item.textContent.trim().replaceAll('\\', '') === '[[page-break]]') { item.className = 'mds-break'; item.dataset.break = '1'; }
    }
    fitZoom();
    const n = pages.refresh();
    $('page-state').textContent = 'A4 ' + n + '쪽';
  }
  function scheduleRender() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 120); }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ text: source.value, name: fileName, mode }));
      $('save-state').textContent = '브라우저에 자동 저장됨';
    } catch { $('save-state').textContent = '자동 저장 안 됨'; }
  }
  function scheduleSave() { $('save-state').textContent = '저장 중…'; clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); }

  function setText(text, name) {
    source.value = text;
    setName(name);
    render();
    save();
  }

  function setMode(next, focus) {
    mode = next === 'split' ? 'split' : 'view';
    document.body.dataset.mode = mode;
    $('btn-split').setAttribute('aria-pressed', String(mode === 'split'));
    $('btn-view').setAttribute('aria-pressed', String(mode === 'view'));
    if (mode === 'split') setTab('source');
    requestAnimationFrame(() => { fitZoom(); pages.refresh(); $('page-state').textContent = 'A4 ' + pages.pages() + '쪽'; if (focus && mode === 'split') source.focus(); });
    scheduleSave();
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
    const text = await file.text();
    setText(text.replace(/^\uFEFF/, ''), file.name);
    live(file.name + ' 파일을 열었습니다.');
  }

  async function openSample() {
    try {
      const res = await fetch('/samples/md-studio-sample.md', { cache: 'no-cache' });
      if (!res.ok) throw Error(String(res.status));
      setText(await res.text(), 'md-studio-sample.md');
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
    if (source.value.trim() && !confirm('현재 내용을 지우고 새 문서를 만들까요? MD 저장으로 먼저 보관할 수 있습니다.')) return;
    setText('', '');
    setMode('split', true);
  }

  // Print: lay the document out exactly as the desktop print output (no page-view spacers),
  // and move it to the body so the print CSS (#paper only) applies.
  let placeholder = null;
  function beforePrint() {
    clearTimeout(renderTimer);
    paper.innerHTML = sanitize(window.mdsRender(source.value));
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
  $('btn-new').addEventListener('click', newDoc);
  $('btn-save').addEventListener('click', downloadMd);
  $('btn-print').addEventListener('click', () => window.print());
  $('btn-split').addEventListener('click', () => setMode('split', true));
  $('btn-view').addEventListener('click', () => setMode('view'));
  $('tab-source').addEventListener('click', () => setTab('source'));
  $('tab-preview').addEventListener('click', () => setTab('preview'));
  source.addEventListener('input', () => { scheduleRender(); scheduleSave(); });
  source.addEventListener('keydown', e => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      source.setRangeText('    ', source.selectionStart, source.selectionEnd, 'end');
      source.dispatchEvent(new Event('input'));
    }
  });
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); downloadMd(); }
    else if (k === 'o') { e.preventDefault(); $('file').click(); }
    else if (k === 'n') { e.preventDefault(); newDoc(); }
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; $('drop-hint').hidden = false; } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('drop-hint').hidden = true; });
  window.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('drop-hint').hidden = true; openFile(e.dataTransfer?.files?.[0]); });

  window.addEventListener('beforeprint', beforePrint);
  window.addEventListener('afterprint', afterPrint);
  let resizeTimer;
  new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { fitZoom(); const n = pages.refresh(); $('page-state').textContent = 'A4 ' + n + '쪽'; }, 80); }).observe(preview);

  // Restore the last session.
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  if (saved && typeof saved.text === 'string') { source.value = saved.text; setName(saved.name); }
  else {
    source.value = '# 새 문서\n\nMD 파일을 열거나 끌어다 놓으세요. **샘플 열기**로 예제 문서를 볼 수도 있습니다.\n';
  }
  document.body.dataset.mode = 'view';
  setMode(saved && saved.mode === 'split' ? 'split' : 'view');
  document.fonts.ready.then(render);
  render();
  window.mdsWeb = { pages: () => pages.pages(), render };
})();
