
(() => {
  const T = window.mdsTools; if (!T) return;
  const groups = document.querySelectorAll('.web-bar > .web-group');
  groups[0].prepend(T.folderToggle);
  const extras = T.el('div', 'web-group mds-extra-tools');
  extras.append(T.aiToggle, T.shareBtn, T.histBtn, T.install);
  document.querySelector('.web-doc').before(extras);
})();
