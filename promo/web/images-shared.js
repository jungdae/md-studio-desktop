// MD Studio web: images in Drive and local documents.
(() => {
  const allowed = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  const drivePattern = /^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)\/view(?:\?[^#]*)?(?:#mds-image(?:=([A-Za-z0-9_-]+))?)?$/;

  function parse(src) {
    const m = drivePattern.exec(src || '');
    return m ? { id: m[1], resourceKey: m[2] || '' } : null;
  }
  function refs(text) {
    const out = new Map();
    const re = /!\[[^\]\n]*\]\(\s*<?(https:\/\/drive\.google\.com\/file\/d\/[A-Za-z0-9_-]+\/view[^)\s>]*)>?(?:\s+["'][^"'\n]*["'])?\s*\)/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      const p = parse(m[1]);
      if (p) out.set(p.id, p);
    }
    return [...out.values()];
  }
  const markdownUrl = f => 'https://drive.google.com/file/d/' + f.id + '/view#mds-image' + (f.resourceKey ? '=' + f.resourceKey : '');

  function createLoader(load, changed) {
    const cache = new Map(), pending = new Map(), failed = new Map();
    let generation = 0;
    function prepare(root) {
      for (const img of root.querySelectorAll('img')) {
        const p = parse(img.getAttribute('src'));
        if (!p) continue;
        img.dataset.mdsImage = p.id;
        const cached = cache.get(p.id);
        if (cached) { img.src = cached; continue; }
        img.removeAttribute('src');
        img.dataset.mdsPending = '1';
        const failedAt = failed.get(p.id);
        if (failedAt && Date.now() - failedAt < 15000) continue;
        if (!pending.has(p.id)) {
          const g = generation;
          const task = (async () => {
            try {
              const blob = await load(p);
              if (g !== generation) return;
              const type = allowed.includes(blob.type) ? blob.type : '';
              if (!type) throw Error('지원하지 않는 이미지입니다.');
              cache.set(p.id, URL.createObjectURL(blob));
            } catch {
              // Show a text alternative rather than a broken image.
              if (g === generation) failed.set(p.id, Date.now());
            } finally {
              if (g === generation) {
                pending.delete(p.id);
                changed?.();
              }
            }
          })();
          pending.set(p.id, task);
        }
      }
    }
    // After a failed load, replace placeholders with accessible alternatives.
    function finish(root) {
      for (const img of root.querySelectorAll('img[data-mds-pending]')) {
        const id = img.dataset.mdsImage;
        if (cache.has(id)) {
          img.src = cache.get(id); delete img.dataset.mdsPending;
        } else if (!pending.has(id)) {
          img.alt = (img.alt ? img.alt + ' · ' : '') + '이미지를 불러올 수 없습니다';
          img.dataset.mdsFailed = '1';
        }
      }
    }
    return {
      prepare(root) { prepare(root); finish(root); },
      async ready() { await Promise.all([...pending.values()]); },
      clear() {
        generation++;
        failed.clear();
        for (const u of cache.values()) URL.revokeObjectURL(u);
        cache.clear(); pending.clear();
      },
      hasPending() { return pending.size > 0; }
    };
  }
  window.mdsImageShared = { allowed, parse, refs, markdownUrl, createLoader };
})();

window.mdsImageShared.publicImage = async function(p) {
  const key = window.MDS_GOOGLE_CONFIG?.apiKey;
  if (!key) throw Error('Google API 설정이 필요합니다.');
  const headers = p.resourceKey ? { 'X-Goog-Drive-Resource-Keys': p.id + '/' + p.resourceKey } : {};
  const apiParam = '&key=' + encodeURIComponent(key);
  const metaRes = await fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(p.id) + '?supportsAllDrives=true&fields=id,mimeType,size,trashed' + apiParam, { headers, cache: 'no-store' });
  if (!metaRes.ok) throw Error('이미지를 불러올 수 없습니다.');
  const meta = await metaRes.json();
  if (meta.trashed || !window.mdsImageShared.allowed.includes(meta.mimeType) || Number(meta.size) > 10 * 1024 * 1024)
    throw Error('지원하지 않는 이미지입니다.');
  const r = await fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(p.id) + '?alt=media&supportsAllDrives=true' + apiParam, { headers, cache: 'no-store' });
  if (!r.ok) throw Error('이미지를 불러올 수 없습니다.');
  return new Blob([await r.arrayBuffer()], { type: meta.mimeType });
};
