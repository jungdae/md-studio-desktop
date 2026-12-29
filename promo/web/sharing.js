// MD Studio web: link sharing and Drive revision history.
(() => {
  const T = window.mdsTools; if (!T) return;
  const { editor, drive, el, button, dialog, show, notify, enc, json, sameAccount, requireDoc, copy, renderDiff } = T;
  const S = window.mdsImageShared;

  // Sharing
  const share = dialog('mds-share', '링크 공유');
  const shareInfo = el('p', 'mds-share-info'); shareInfo.id = 'mds-share-info';
  const shareUrl = el('input', 'mds-input'); shareUrl.id = 'mds-share-url';
  shareUrl.readOnly = true; shareUrl.hidden = true; shareUrl.setAttribute('aria-label', '보기 전용 공유 링크');
  const shareError = el('p', 'drive-error'); shareError.setAttribute('role', 'alert');
  const shareActions = el('div', 'drive-dialog-actions');
  const enable = button('링크 공유하기', () => performShare(true), { id: 'mds-share-enable', cls: 'primary' });
  const disable = button('공유 해제', () => performShare(false), { id: 'mds-share-disable' });
  const copyBtn = button('링크 복사', async () => {
    if (await copy(shareUrl.value)) notify('공유 링크를 복사했습니다.');
    else { shareUrl.select(); shareError.textContent = '링크를 선택했습니다. 직접 복사해 주세요.'; }
  }, { id: 'mds-share-copy', icon: 'copy' });
  shareActions.append(disable, copyBtn, enable);
  share.append(shareInfo, shareUrl, shareError, shareActions);
  let shareDoc = null, sharing = false;

  function setShareState(state) {
    enable.hidden = state !== 'private';
    disable.hidden = state !== 'public';
    copyBtn.hidden = state !== 'public';
    shareUrl.hidden = state !== 'public';
  }
  function viewerUrl(c) {
    const params = new URLSearchParams({ id: c.meta.id });
    if (c.resourceKey) params.set('rk', c.resourceKey);
    return (location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? location.origin : 'https://md-studio-desktop.vercel.app') + '/view/?' + params;
  }
  async function openShare() {
    const c = requireDoc(); if (!c) return;
    try {
      sameAccount(c);
      shareDoc = c; shareError.textContent = '';
      shareInfo.textContent = '공유 상태를 확인하는 중…';
      setShareState('loading'); show(share);
      shareUrl.value = viewerUrl(c);
      const images = S.refs(editor.text());
      const pub = await T.isPublic(c.meta.id, c.resourceKey, c.ref);
      if (pub) {
        shareInfo.textContent = '‘' + c.meta.name + '’ 문서는 링크를 가진 모든 사람이 로그인 없이 볼 수 있습니다. 공유를 해제하면 문서' +
          (images.length ? '와 문서에 포함된 MD Studio 이미지' : '') + '의 링크 공개가 취소됩니다.';
        setShareState('public');
      } else {
        shareInfo.textContent = '‘' + c.meta.name + '’ 문서를 링크를 가진 모든 사람에게 공개할까요? 공개하면 링크를 받은 사람은 로그인하지 않아도 문서를 볼 수 있으며, 링크를 다른 사람에게 전달할 수도 있습니다.' +
          (images.length ? ' 문서에 포함된 MD Studio 이미지 ' + images.length + '개도 함께 공개됩니다.' : '');
        setShareState('private');
      }
    } catch (e) { shareError.textContent = e.message; }
  }

  async function ownedImages(text) {
    const out = [];
    for (const p of S.refs(text)) {
      try {
        const m = await json('files/' + enc(p.id) + '?supportsAllDrives=true&fields=id,appProperties,trashed', {
          headers: drive.resourceHeaders(p.id, p.resourceKey)
        });
        if (!m.trashed && m.appProperties?.mdStudio === 'image') out.push(p);
      } catch (e) {
        if (e.status !== 403 && e.status !== 404) throw e;
      }
    }
    return out;
  }

  async function performShare(on) {
    const c = shareDoc;
    if (!c || sharing) return;
    sharing = true; shareError.textContent = '';
    enable.disabled = disable.disabled = true;
    try {
      sameAccount(c);
      if (on) {
        const ok = await drive.save();
        if (!ok) throw Error('문서를 Drive에 저장하지 못해 공유하지 않았습니다. 저장 상태를 확인하세요.');
      }
      sameAccount(c);
      // Capture image references from the current document; when unsharing, also include the saved version.
      const content = editor.text() + '\n' + (drive.current()?.saved || '');
      let imageErrors = 0;
      await drive.exclusive(c.ref, async () => {
        const images = await ownedImages(content);
        if (on) {
          await T.makePublic(c.meta.id, c.resourceKey, c.ref);
          for (const p of images) {
            try { await T.makePublic(p.id, p.resourceKey, c.ref); }
            catch { imageErrors++; }
          }
        } else {
          const remove = async (id, rk) => {
            const ps = await T.permissions(id, rk, c.ref);
            for (const p of ps.filter(x => x.type === 'anyone')) {
              await drive.request('files/' + enc(id) + '/permissions/' + enc(p.id) + '?supportsAllDrives=true', {
                method: 'DELETE', headers: drive.resourceHeaders(id, rk), onUnauthorized: true
              }, c.ref);
            }
          };
          await remove(c.meta.id, c.resourceKey);
          for (const p of images) {
            try { await remove(p.id, p.resourceKey); }
            catch { imageErrors++; }
          }
        }
      });
      if (on) {
        shareUrl.value = viewerUrl(c);
        setShareState('public');
        shareInfo.textContent = '링크를 가진 모든 사람이 이 문서를 볼 수 있습니다.';
        const copied = await copy(shareUrl.value);
        notify(copied ? '보기 전용 공유 링크를 복사했습니다.' : '공유 링크를 만들었습니다. 링크를 복사해 주세요.');
      } else {
        share.close();
        notify('문서의 링크 공유를 해제했습니다.');
      }
      if (imageErrors) {
        if (!share.open) show(share);
        shareError.textContent = '이미지 ' + imageErrors + '개의 공유 설정을 바꾸지 못했습니다. 다시 시도하거나 Google Drive에서 확인하세요.';
        if (!on) {
          // Allow retrying image revocation even though the document itself is private.
          shareInfo.textContent = '문서는 공유 해제되었지만 일부 이미지의 공유가 남아 있습니다.';
          setShareState('public');
          shareUrl.hidden = true; copyBtn.hidden = true;
        }
      }
    } catch (e) {
      shareError.textContent = e.retry ? 'Google 인증이 갱신되었습니다. 다시 시도하세요.' : e.message;
    } finally {
      sharing = false; enable.disabled = disable.disabled = false;
    }
  }
  share.addEventListener('cancel', e => { if (sharing) e.preventDefault(); });

  // Revisions
  const hist = dialog('mds-history', '버전 기록', true);
  const layout = el('div', 'mds-history-layout');
  const listEl = el('div', 'mds-history-list'); listEl.id = 'mds-history-list';
  const detail = el('div', 'mds-history-detail');
  const more = button('이전 버전 더 보기', () => loadRevisions(true)); more.hidden = true;
  const listWrap = el('div'); listWrap.append(listEl, more);
  const viewTabs = el('div', 'mds-row');
  const tabs = {};
  for (const [key, label] of [['preview', '미리 보기'], ['inline', '통합 비교'], ['split', '나란히 비교']]) {
    tabs[key] = button(label, () => { viewMode = key; renderHistory(); }, { id: 'mds-history-' + key });
    viewTabs.append(tabs[key]);
  }
  const histStatus = el('p', 'drive-muted'); histStatus.setAttribute('role', 'status');
  const content = el('div', 'mds-history-content'); content.id = 'mds-history-content';
  const restore = button('이 버전으로 되돌리기', () => restoreRevision(), { id: 'mds-history-restore', cls: 'primary' });
  const footer = el('div', 'drive-dialog-actions'); footer.append(restore);
  detail.append(viewTabs, histStatus, content, footer);
  layout.append(listWrap, detail); hist.append(layout);
  let histDoc = null, nextPage = '', selected = null, selectedText = null, viewMode = 'preview', histSeq = 0, restoring = false;

  async function openHistory() {
    const c = requireDoc(); if (!c) return;
    histDoc = c; nextPage = ''; selected = null; selectedText = null; histSeq++;
    listEl.replaceChildren(); content.replaceChildren();
    viewMode = 'preview'; restore.disabled = true;
    show(hist);
    await loadRevisions(false);
  }
  async function loadRevisions(append) {
    const c = histDoc; if (!c) return;
    const seq = histSeq;
    histStatus.textContent = '버전 기록을 불러오는 중…';
    try {
      sameAccount(c);
      const params = new URLSearchParams({
        pageSize: '100',
        fields: 'nextPageToken,revisions(id,modifiedTime,lastModifyingUser(displayName),size,keepForever,md5Checksum)'
      });
      if (append && nextPage) params.set('pageToken', nextPage);
      const data = await json('files/' + enc(c.meta.id) + '/revisions?' + params, {
        headers: drive.resourceHeaders(c.meta.id, c.resourceKey)
      }, c.ref);
      if (seq !== histSeq) return;
      nextPage = data.nextPageToken || '';
      more.hidden = !nextPage;
      if (!append) listEl.replaceChildren();
      // Combine pages, then display newest first.
      const existing = append ? [...listEl.querySelectorAll('button')].map(b => JSON.parse(b.dataset.revision)) : [];
      const all = existing.concat(data.revisions || []);
      all.sort((a, b) => String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || '')));
      listEl.replaceChildren();
      for (const rev of all) {
        const b = el('button', 'wb mds-revision'); b.type = 'button';
        b.dataset.revision = JSON.stringify(rev); b.dataset.id = rev.id;
        const date = rev.modifiedTime ? new Date(rev.modifiedTime).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '시간 없음';
        b.append(el('strong', '', date));
        const sub = [rev.lastModifyingUser?.displayName, String(rev.id) === String(c.meta.headRevisionId) ? 'Drive 최신 버전' : ''].filter(Boolean).join(' · ');
        if (sub) b.append(el('small', '', sub));
        b.setAttribute('aria-pressed', String(selected?.id === rev.id));
        b.onclick = () => selectRevision(rev);
        listEl.append(b);
      }
      histStatus.textContent = all.length ? '버전을 선택하면 내용을 볼 수 있습니다. Google Drive는 오래된 버전을 자동으로 삭제할 수 있습니다.' : '저장된 버전이 없습니다.';
      if (!append && all.length) await selectRevision(all[0]);
    } catch (e) {
      if (seq === histSeq) histStatus.textContent = e.message;
    }
  }
  async function selectRevision(rev) {
    const c = histDoc;
    const seq = ++histSeq;
    selected = rev; selectedText = null;
    restore.disabled = true; content.replaceChildren();
    for (const b of listEl.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.id === String(rev.id)));
    histStatus.textContent = '버전 내용을 불러오는 중…';
    try {
      sameAccount(c);
      if (Number(rev.size) > drive.MAX) throw Error('5MB를 넘는 버전은 열 수 없습니다.');
      const r = await drive.request('files/' + enc(c.meta.id) + '/revisions/' + enc(rev.id) + '?alt=media', {
        headers: drive.resourceHeaders(c.meta.id, c.resourceKey)
      }, c.ref);
      const bytes = await r.arrayBuffer();
      if (bytes.byteLength > drive.MAX) throw Error('5MB를 넘는 버전은 열 수 없습니다.');
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw Error('이 버전은 UTF-8 텍스트가 아닙니다.'); }
      text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      if (seq !== histSeq) return;
      selectedText = text;
      histStatus.textContent = '';
      renderHistory();
    } catch (e) {
      if (seq === histSeq) histStatus.textContent = e.message;
    }
  }
  function renderHistory() {
    for (const [k, b] of Object.entries(tabs)) b.setAttribute('aria-pressed', String(k === viewMode));
    if (selectedText === null) return;
    content.replaceChildren();
    if (viewMode === 'preview') {
      const article = el('article', 'toastui-editor-contents mds-history-preview');
      // Preview extracted text as sanitized content; avoid fetching untrusted image URLs.
      article.innerHTML = window.DOMPurify.sanitize(window.mdsRender(selectedText));
      for (const img of article.querySelectorAll('img')) {
        if (!/^(data:image\/)/i.test(img.getAttribute('src') || '') && !S.parse(img.getAttribute('src'))) img.remove();
      }
      if (window.mdsPrepareImages) window.mdsPrepareImages(article);
      for (const a of article.querySelectorAll('a')) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); }
      content.append(article);
    } else renderDiff(content, editor.text(), selectedText, viewMode, ['현재 내용', '선택한 버전']);
    restore.disabled = restoring || !histDoc || !!histDoc.readOnly || selectedText === editor.text();
  }
  async function restoreRevision() {
    if (!histDoc || selectedText === null || restoring) return;
    const c = histDoc, text = selectedText;
    try {
      sameAccount(c);
      if (drive.current().readOnly) throw Error('읽기 전용 문서입니다.');
      if (!confirm('이 버전으로 되돌릴까요? 선택한 내용이 새 버전으로 저장되며, 현재 내용도 버전 기록에 남습니다.')) return;
      restoring = true; restore.disabled = true;
      // Save current edits first so they remain available in revision history.
      const saved = await drive.save();
      sameAccount(c);
      if (!saved) throw Error('현재 변경 내용을 저장하지 못해 되돌리지 않았습니다. 저장 상태나 충돌을 확인하세요.');
      editor.preserve();
      editor.apply(0, editor.text().length, text);
      editor.preserve();
      const ok = await drive.save();
      if (!ok) throw Error('선택한 버전을 편집기에 불러왔지만 Drive에 저장하지 못했습니다. 저장 상태를 확인하세요.');
      hist.close();
      notify('이전 버전을 새 버전으로 저장했습니다.');
    } catch (e) {
      histStatus.textContent = e.message;
    } finally {
      restoring = false;
      if (hist.open) restore.disabled = selectedText === null || !!histDoc?.readOnly || selectedText === editor.text();
    }
  }

  const shareBtn = button('보기 전용 링크 공유', openShare, { icon: 'share', id: 'btn-share' });
  const histBtn = button('버전 기록', openHistory, { icon: 'history', id: 'btn-history' });
  const imageBtn = button('이미지 넣기', () => T.insertImages(), { icon: 'image', id: 'btn-image' });
  T.shareBtn = shareBtn; T.histBtn = histBtn; T.imageBtn = imageBtn;

  // Duplicate entries in the Drive menu keep document actions easy to find.
  const menu = el('div', 'mds-drive-tools'); menu.id = 'mds-drive-tools';
  menu.append(
    button('링크 공유', openShare, { leading: 'share', id: 'drive-share' }),
    button('버전 기록', openHistory, { leading: 'history', id: 'drive-history' })
  );
  document.getElementById('drive-current').after(menu);
  const imageMenu = button('이미지 넣기', () => T.insertImages(), { leading: 'image', id: 'drive-image' });
  document.querySelector('#drive-panel .drive-privacy').before(imageMenu);

  function update() {
    const c = drive.current();
    const available = !!(c && drive.signedIn());
    shareBtn.disabled = histBtn.disabled = !available;
    shareBtn.hidden = histBtn.hidden = !c;
    menu.hidden = !available;
    imageBtn.disabled = !!c?.readOnly;
    imageMenu.disabled = !!c?.readOnly;
    if (share.open && shareDoc && !drive.same(shareDoc.ref) && !sharing) share.close();
    if (hist.open && histDoc && !drive.same(histDoc.ref) && !restoring) hist.close();
  }
  document.addEventListener('mds-drive-change', update);
  update();
})();
