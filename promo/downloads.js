(() => {
  const targets = [...document.querySelectorAll('[data-download-count]')];
  if (!targets.length) return;
  fetch('/api/downloads', { headers: { Accept: 'application/json' } })
    .then(r => { if (!r.ok) throw Error('unavailable'); return r.json(); })
    .then(data => {
      if (!Number.isSafeInteger(data.total) || data.total < 0) return;
      for (const el of targets) {
        const version = el.dataset.version;
        let text = '누적 다운로드 ' + data.total.toLocaleString('ko-KR') + '회';
        const current = data.versions && Object.prototype.hasOwnProperty.call(data.versions, version) ? data.versions[version] : null;
        if (Number.isSafeInteger(current) && current >= 0)
          text += ' · 이번 버전 ' + current.toLocaleString('ko-KR') + '회';
        el.textContent = text;
        el.hidden = false;
      }
    })
    .catch(() => { for (const el of targets) el.hidden = true; });
})();
