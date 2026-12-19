(() => {
  const nav = document.getElementById('nav');
  const toggle = document.getElementById('nav-toggle');
  function revealAnchor() {
    const target = document.getElementById(location.hash.slice(1));
    if (target?.matches('details')) target.open = true;
    for (const link of document.querySelectorAll('.version-side nav a')) {
      if (link.hash === location.hash || (!location.hash && link === link.parentElement.firstElementChild)) link.setAttribute('aria-current','location');
      else link.removeAttribute('aria-current');
    }
  }
  window.addEventListener('hashchange', revealAnchor);
  revealAnchor();
  if (nav && toggle) {
    const active = Array.from(nav.querySelectorAll('a')).find(link=>link.pathname === location.pathname && !link.hash);
    active?.setAttribute('aria-current','page');
    function closeNav() {
      nav.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
    }
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
    nav.addEventListener('click', (e) => {
      if (e.target.closest('a')) closeNav();
    });
    document.addEventListener('keydown', e=>{
      if (e.key==='Escape' && nav.classList.contains('open')) { closeNav(); toggle.focus(); }
    });
    document.addEventListener('click',e=>{ if (!e.target.closest('#nav,#nav-toggle')) closeNav(); });
  }

  const demo = document.getElementById('demo');
  const caption = document.getElementById('screen-caption');
  document.querySelectorAll('.modes button[data-screen]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.modes button[data-screen]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      if (demo) {
        demo.src = '/assets/' + btn.dataset.screen + '.png';
        demo.alt = btn.dataset.alt || '';
        const wrap = demo.closest('.zoomable');
        if (wrap) wrap.setAttribute('aria-label', (btn.textContent || '').trim() + ' 화면 크게 보기');
      }
      if (caption) caption.textContent = btn.dataset.alt || '';
    });
  });

  const box = document.getElementById('lightbox');
  if (box && typeof box.showModal === 'function') {
    const img = box.querySelector('img');
    const title = box.querySelector('strong');
    document.querySelectorAll('.zoomable').forEach((btn) => {
      btn.addEventListener('click', () => {
        const src = btn.querySelector('img');
        if (!src) return;
        img.src = src.currentSrc || src.src;
        img.alt = src.alt || '';
        title.textContent = src.alt || '';
        box.showModal();
      });
    });
    box.querySelector('button').addEventListener('click', () => box.close());
    box.addEventListener('click', (e) => { if (e.target === box) box.close(); });
  }

  const copy = document.getElementById('copy');
  const hash = document.getElementById('hash');
  const feedback = document.getElementById('feedback');
  if (copy && hash) {
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(hash.textContent.trim());
        if (feedback) feedback.textContent = 'SHA-256 값을 복사했습니다.';
      } catch {
        if (feedback) feedback.textContent = '복사하지 못했습니다. 값을 직접 선택해 복사하세요.';
      }
    });
  }
})();
