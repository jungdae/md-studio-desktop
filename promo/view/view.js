// Public read-only viewer. Uses only the browser's restricted public API key.
(() => {
  const $ = id => document.getElementById(id);
  const paper = $('paper'), preview = $('pane-preview'), status = $('view-status');
  const pages = window.mdsSetupPages(preview);
  const S = window.mdsImageShared;
  let loaded = false, timer;
  function fit() {
    const avail = preview.clientWidth - 24;
    const zoom = avail > 0 ? Math.min(1, avail / (210 * 96 / 25.4)) : 1;
    preview.style.setProperty('--pg-zoom', String(Math.max(.3, zoom)));
    paper.style.setProperty('--pg-zoom', String(Math.max(.3, zoom)));
    if (loaded) pages.refresh();
  }
  const loader = S.createLoader(p => S.publicImage(p), () => {
    loader.prepare(paper);
    clearTimeout(timer); timer = setTimeout(fit, 100);
  });
  paper.addEventListener('load', e => { if (e.target.tagName === 'IMG') fit(); }, true);

  async function load() {
    try {
      const params = new URLSearchParams(location.search);
      const id = params.get('id') || '', rk = params.get('rk') || '';
      const valid = /^[A-Za-z0-9_-]{1,256}$/;
      if (!valid.test(id) || (rk && !valid.test(rk))) throw Error('올바른 공유 링크가 아닙니다.');
      const key = window.MDS_GOOGLE_CONFIG?.apiKey;
      if (!key) throw Error('공유 문서 보기에 필요한 설정이 없습니다.');
      const headers = rk ? { 'X-Goog-Drive-Resource-Keys': id + '/' + rk } : {};
      const base = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id);
      const api = '&key=' + encodeURIComponent(key);
      const check = r => {
        if (r.status === 401 || r.status === 403 || r.status === 404)
          throw Error('문서를 열 수 없습니다. 문서가 삭제되었거나 링크 공유가 해제되었을 수 있습니다.');
        if (!r.ok) throw Error('문서를 불러오지 못했습니다. 잠시 후 다시 시도하세요.');
      };
      const mr = await fetch(base + '?supportsAllDrives=true&fields=id,name,mimeType,size,trashed' + api, { headers, cache: 'no-store' });
      check(mr);
      const m = await mr.json();
      if (m.trashed) throw Error('삭제된 문서입니다.');
      const supported = /\.(md|markdown|mdown|txt)$/i.test(m.name || '') ||
        ['text/markdown', 'text/x-markdown', 'text/plain', 'text/x-web-markdown'].includes(m.mimeType);
      if (!supported || /^application\/vnd\.google-apps\./.test(m.mimeType || '')) throw Error('마크다운 또는 텍스트 문서만 볼 수 있습니다.');
      if (Number(m.size) > 5 * 1024 * 1024) throw Error('5MB를 넘는 문서는 볼 수 없습니다.');
      const r = await fetch(base + '?alt=media&supportsAllDrives=true' + api, { headers, cache: 'no-store' });
      check(r);
      const bytes = await r.arrayBuffer();
      if (bytes.byteLength > 5 * 1024 * 1024) throw Error('5MB를 넘는 문서는 볼 수 없습니다.');
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw Error('UTF-8 문서가 아닙니다.'); }
      paper.innerHTML = window.DOMPurify.sanitize(window.mdsRender(text.replace(/^\uFEFF/, '')));
      for (const img of paper.querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (!/^data:image\/(png|jpeg|gif|webp);/i.test(src) && !S.parse(src)) {
          const alt = document.createElement('span');
          alt.textContent = img.alt || '';
          img.replaceWith(alt);
        }
      }
      for (const a of paper.querySelectorAll('a')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      for (const item of [...paper.children])
        if (item.textContent.trim() === '[[page-break]]') { item.className = 'mds-break'; item.replaceChildren(); }
      loader.prepare(paper);
      $('view-name').textContent = m.name || '공유 문서';
      document.title = (m.name || '공유 문서') + ' · MD Studio';
      status.hidden = true;
      $('view-print').disabled = false;
      loaded = true;
      fit();
      document.fonts.ready.then(fit);
    } catch (e) {
      status.hidden = false;
      status.textContent = e instanceof TypeError ? '네트워크에 연결할 수 없습니다. 연결을 확인한 뒤 다시 시도하세요.' : e.message;
    }
  }
  new ResizeObserver(fit).observe(preview);
  let originalParent = null;
  window.addEventListener('beforeprint', () => {
    if (!loaded || originalParent) return;
    originalParent = paper.parentNode;
    pages.preparePrint();
    document.body.append(paper);
  });
  window.addEventListener('afterprint', () => {
    if (originalParent) { originalParent.prepend(paper); originalParent = null; fit(); }
  });
  $('view-print').addEventListener('click', async () => { await loader.ready(); window.print(); });
  load();
})();
