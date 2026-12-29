// MD Studio web: AI assistant. Results are applied only after an explicit user action.
(() => {
  const T = window.mdsTools; if (!T) return;
  const { $, editor, drive, el, button, dialog, show, renderDiff, notify } = T;
  const source = $('source');
  const panel = el('aside', 'mds-ai');
  panel.id = 'mds-ai'; panel.hidden = true;
  panel.setAttribute('aria-label', 'AI 문서 도우미');

  const head = el('div', 'drive-heading');
  const settingsToggle = button('AI 설정', () => { settingsBox.hidden = !settingsBox.hidden; settingsToggle.setAttribute('aria-expanded', String(!settingsBox.hidden)); if (!settingsBox.hidden) keyInput.focus(); }, { icon: 'settings', id: 'mds-ai-settings' });
  settingsToggle.setAttribute('aria-expanded', 'false');
  head.append(el('h2', '', 'AI 문서 도우미'), settingsToggle, button('AI 문서 도우미 닫기', () => close(), { icon: 'close' }));
  const intro = el('p', 'drive-muted', '버튼을 누르면 선택한 텍스트 또는 현재 문서가 xAI로 전송됩니다. ');
  const privacy = el('a', '', '개인정보처리방침'); privacy.href = '/privacy/'; privacy.target = '_blank'; privacy.rel = 'noopener';
  intro.append(privacy);
  const loginBox = el('div', 'mds-ai-login');
  const login = button('Google 로그인', async () => {
    await drive.login(); update();
  }, { cls: 'primary', id: 'mds-ai-login' });
  loginBox.append(el('span', 'drive-muted', '로그인하면 사용할 수 있어요. 위 도구 모음의 ‘로그인’ 버튼이나 아래 버튼으로 Google 로그인하세요. 내 xAI API 키가 있으면 로그인 없이 사용할 수 있습니다.'), login);

  // Optional personal xAI key. Stored only in this browser's localStorage.
  const KEY_STORE = 'mdstudio-ai-xai-key';
  const MODEL = 'grok-4.20-non-reasoning';
  const ACTIONS = {
    meeting: '사용자의 메모를 한국어 회의록 마크다운으로 정리하세요. 제목, 일시·장소, 참석자, 안건, 논의 내용, 결정 사항, 할 일(담당자·기한 표)을 포함하세요. 메모에 없는 사실은 지어내지 말고 확인 필요로 표시하세요.',
    report: '사용자의 메모를 한국어 업무보고 마크다운으로 정리하세요. 제목, 보고 요약, 추진 내용, 주요 결과, 문제점, 향후 계획을 포함하세요. 메모에 없는 사실은 지어내지 마세요.',
    polish: '원문의 의미와 언어, 마크다운 구조를 유지하면서 문장을 자연스럽고 명확하게 다듬으세요.',
    summary: '원문의 핵심 내용을 한국어 마크다운 요약으로 간결하게 작성하세요.',
    table: '주어진 내용을 한국어 또는 원문의 언어로 적절한 열이 있는 마크다운 표로 변환하세요. 마크다운 표만 반환하세요.',
    free: '사용자의 요청에 따라 문서 작성을 도와주세요.'
  };
  const settingsBox = el('div', 'mds-ai-settings'); settingsBox.id = 'mds-ai-settings-box'; settingsBox.hidden = true;
  const keyLabel = el('label', 'mds-label', '내 xAI API 키'); keyLabel.htmlFor = 'mds-ai-key';
  const keyInput = el('input', 'mds-ai-key');
  keyInput.id = 'mds-ai-key'; keyInput.type = 'password'; keyInput.autocomplete = 'off'; keyInput.spellcheck = false;
  keyInput.placeholder = 'xai-...'; keyInput.maxLength = 512;
  const keyNote = el('p', 'drive-muted', '이 브라우저에만 저장됩니다. 키를 넣으면 Google 로그인 없이, 하루 사용 횟수 제한 없이 내 키로 xAI에 직접 요청합니다.');
  const keyState = el('p', 'mds-ai-key-state'); keyState.id = 'mds-ai-key-state';
  const keyRow = el('div', 'mds-row');
  const keySave = button('저장', () => {
    const v = keyInput.value.trim();
    if (!/^[\x21-\x7e]{8,512}$/.test(v)) { keyState.textContent = '키 형식을 확인해 주세요.'; return; }
    try { localStorage.setItem(KEY_STORE, v); } catch { keyState.textContent = '이 브라우저에 저장할 수 없습니다.'; return; }
    keyInput.value = '';
    update();
  }, { cls: 'primary', id: 'mds-ai-key-save' });
  const keyDelete = button('삭제', () => {
    try { localStorage.removeItem(KEY_STORE); } catch {}
    keyInput.value = '';
    update();
  }, { id: 'mds-ai-key-delete' });
  keyRow.append(keySave, keyDelete);
  settingsBox.append(keyLabel, keyInput, keyNote, keyRow, keyState);
  function userKey() { try { return String(localStorage.getItem(KEY_STORE) || '').trim(); } catch { return ''; } }

  const target = el('p', 'mds-ai-target'); target.id = 'mds-ai-target';
  const actions = el('div', 'mds-ai-actions');
  const list = [
    ['meeting', '메모 → 회의록'],
    ['report', '메모 → 업무보고'],
    ['polish', '문장 다듬기'],
    ['summary', '요약'],
    ['table', '선택 텍스트 → 표']
  ];
  for (const [action, label] of list) {
    const b = button(label, () => run(action), { id: 'mds-ai-' + action });
    b.dataset.action = action;
    actions.append(b);
  }
  const label = el('label', 'mds-label', '직접 요청'); label.htmlFor = 'mds-ai-prompt';
  const prompt = el('textarea', 'mds-ai-prompt');
  prompt.id = 'mds-ai-prompt'; prompt.rows = 3; prompt.maxLength = 2000;
  prompt.placeholder = '예: 이 내용을 초등학생도 이해하기 쉽게 바꿔 줘';
  const runRow = el('div', 'mds-row');
  const send = button('요청하기', () => run('free'), { cls: 'primary', id: 'mds-ai-free' });
  const stop = button('중지', () => controller?.abort(), { id: 'mds-ai-stop' }); stop.hidden = true;
  runRow.append(send, stop);
  const status = el('p', 'mds-ai-status'); status.id = 'mds-ai-status'; status.setAttribute('role', 'status');

  const resultBox = el('div', 'mds-ai-result'); resultBox.hidden = true;
  const resultHead = el('div', 'mds-row');
  const previewTab = button('결과', () => setView('preview'), { id: 'mds-ai-preview-tab' });
  const diffTab = button('변경 비교', () => setView('diff'), { id: 'mds-ai-diff-tab' });
  resultHead.append(previewTab, diffTab);
  const output = el('textarea', 'mds-ai-output');
  output.id = 'mds-ai-output'; output.setAttribute('aria-label', 'AI 결과 마크다운'); output.rows = 10;
  const diffBox = el('div', 'mds-ai-diff'); diffBox.hidden = true;
  const applyRow = el('div', 'mds-ai-apply');
  const insert = button('아래에 삽입', () => apply('insert'), { id: 'mds-ai-insert' });
  const replace = button('바꾸기', () => apply('replace'), { id: 'mds-ai-replace', cls: 'primary' });
  const discard = button('버리기', () => clearResult(), { id: 'mds-ai-discard' });
  applyRow.append(insert, replace, discard);
  resultBox.append(el('h3', '', '미리 보기'), resultHead, output, diffBox, applyRow);
  panel.append(head, intro, settingsBox, loginBox, target, actions, label, prompt, runRow, status, resultBox);
  document.body.append(panel);

  let selection = null, controller = null, result = null;
  let toggle = null;

  function captureSelection() {
    selection = {
      generation: editor.snapshot().generation,
      start: source.selectionStart, end: source.selectionEnd,
      text: source.value
    };
    updateTarget();
  }
  for (const type of ['select', 'keyup', 'mouseup', 'input', 'focus'])
    source.addEventListener(type, captureSelection);

  function currentSelection() {
    const snap = editor.snapshot();
    if (selection && selection.generation === snap.generation && selection.text === snap.text) return selection;
    const caret = source.selectionEnd;
    return { generation: snap.generation, start: Math.min(caret, snap.text.length), end: Math.min(caret, snap.text.length), text: snap.text };
  }
  function updateTarget() {
    const s = currentSelection();
    const n = s.end - s.start;
    target.textContent = n ? '선택한 텍스트 ' + n.toLocaleString('ko-KR') + '자를 사용합니다.' :
      '선택한 텍스트가 없어 현재 문서 전체를 사용합니다.';
  }
  function update() {
    const signed = drive.signedIn();
    const own = !!userKey();
    loginBox.hidden = signed || own;
    keyState.textContent = own ? '내 xAI API 키를 사용 중입니다. (이 브라우저에만 저장됨)' : '저장된 키가 없습니다. 키가 없으면 Google 로그인 후 MD Studio 공용 키로 사용합니다.';
    keyDelete.hidden = !own;
    settingsToggle.classList.toggle('mds-ai-has-key', own);
    if (toggle) {
      const locked = !(signed || own);
      toggle.classList.toggle('mds-locked', locked);
      toggle.title = locked ? 'AI 문서 도우미 · 로그인하면 사용할 수 있어요' : 'AI 문서 도우미';
      toggle.setAttribute('aria-label', locked ? 'AI 문서 도우미 (로그인하면 사용할 수 있어요)' : 'AI 문서 도우미');
    }
    for (const b of [...actions.querySelectorAll('button'), send])
      b.disabled = !(signed || own) || !!controller || navigator.onLine === false;
    updateTarget();
  }
  function open() {
    drive.closePanel();
    if (document.activeElement === source) captureSelection();
    panel.hidden = false;
    document.body.classList.add('mds-ai-open');
    toggle?.setAttribute('aria-expanded', 'true');
    update();
  }
  function close() {
    panel.hidden = true;
    document.body.classList.remove('mds-ai-open');
    toggle?.setAttribute('aria-expanded', 'false');
  }
  function clearResult() {
    result = null; resultBox.hidden = true; output.value = ''; diffBox.replaceChildren();
  }
  function setView(view) {
    if (!result) return;
    const isDiff = view === 'diff';
    output.hidden = isDiff; diffBox.hidden = !isDiff;
    previewTab.setAttribute('aria-pressed', String(!isDiff));
    diffTab.setAttribute('aria-pressed', String(isDiff));
    if (isDiff) renderDiff(diffBox, result.original.slice(result.start, result.end), output.value, 'inline');
  }
  output.addEventListener('input', () => { if (result) result.text = output.value; });

  // Calls xAI straight from the browser so a personal key never touches MD Studio's server.
  // Returns null when the request could not be sent at all (network/CORS), so the caller can fall back.
  async function directXai(key, action, text, promptText, signal) {
    const system = '당신은 MD Studio의 문서 작성 도우미입니다. 결과는 마크다운으로만 반환하고, 전체를 코드 블록으로 감싸지 마세요. ' +
      '이미지 URL이나 마크다운 링크는 요청에서 명시하지 않는 한 가능한 한 유지하세요. ' + ACTIONS[action];
    const userContent = JSON.stringify({ document: text, ...(promptText.trim() ? { request: promptText } : {}) });
    let res;
    try {
      res = await fetch('https://api.x.ai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: MODEL, stream: true, max_tokens: 3000, messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }] }),
        signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'
      });
    } catch (e) {
      if (signal.aborted) throw e;
      return null;
    }
    if (!res.ok) {
      try { await res.body?.cancel(); } catch {}
      if (res.status === 400 || res.status === 401 || res.status === 403) throw Error('내 xAI API 키가 올바르지 않거나 사용할 수 없습니다. AI 설정에서 키를 확인해 주세요.');
      if (res.status === 429) throw Error('xAI 요청이 많거나 내 xAI 계정의 사용 한도에 도달했습니다. 잠시 후 다시 시도하세요.');
      throw Error('xAI에서 응답을 받지 못했습니다 (' + res.status + '). 잠시 후 다시 시도하세요.');
    }
    return res;
  }

  async function run(action) {
    if (controller) return;
    const ownKey = userKey();
    if (!drive.signedIn() && !ownKey) { update(); return; }
    const s = currentSelection();
    const selected = s.end > s.start;
    const start = selected ? s.start : 0;
    const end = selected ? s.end : s.text.length;
    const text = s.text.slice(start, end);
    const request = action === 'free' ? prompt.value.trim() : '';
    status.textContent = ''; status.removeAttribute('data-error');
    if (action === 'table' && !selected) { setError('표로 바꿀 텍스트를 원문에서 먼저 선택하세요.'); return; }
    if (action === 'free' && !request) { setError('AI에게 요청할 내용을 입력하세요.'); prompt.focus(); return; }
    if (action !== 'free' && !text.trim()) { setError('처리할 문서 내용이 없습니다.'); return; }
    if (text.length + request.length > 20000) {
      setError('한 번에 최대 20,000자까지 보낼 수 있습니다. 문서에서 필요한 부분만 선택하세요.'); return;
    }
    if (result && !confirm('이전 AI 결과를 버리고 새로 요청할까요?')) return;
    clearResult();

    const cur = drive.current();
    const context = { generation: s.generation, original: s.text, start, end, selected, caret: s.end, ref: cur?.ref || null };
    controller = new AbortController();
    const mine = controller;
    stop.hidden = false; status.textContent = 'AI가 작성하고 있습니다…';
    update();
    let content = '', complete = false, truncated = false, remaining = null, serverStream = false;
    try {
      let res;
      if (ownKey) {
        res = await directXai(ownKey, action, text, request, mine.signal);
        // If the browser cannot reach xAI directly, fall back to our server,
        // which forwards the key for this request only and never stores it.
        if (!res) {
          res = await fetch('/api/ai', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-User-XAI-Key': ownKey },
            body: JSON.stringify({ action, text, prompt: request }),
            signal: mine.signal, cache: 'no-store'
          });
          serverStream = true;
        }
      } else {
        const token = await drive.token(true);
        // Prevent sending a request for an account that changed while obtaining the token.
        res = await fetch('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ action, text, prompt: request }),
          signal: mine.signal, cache: 'no-store'
        });
        serverStream = true;
      }
      if (!res.ok) {
        let data = null; try { data = await res.json(); } catch {}
        throw Error(data?.error || 'AI 요청에 실패했습니다 (' + res.status + ').');
      }
      resultBox.hidden = false;
      output.readOnly = true;
      for (const b of [insert, replace, discard]) b.disabled = true;
      output.hidden = false; diffBox.hidden = true;
      const reader = res.body.getReader(), decoder = new TextDecoder();
      let buffer = '';
      const consume = line => {
        if (!line.trim()) return;
        let payload = line.trim();
        if (!serverStream) {
          if (!payload.startsWith('data:')) return;
          payload = payload.slice(5).trim();
          if (!payload) return;
          if (payload === '[DONE]') { complete = true; return; }
        }
        const data = JSON.parse(payload);
        if (data.error) throw Error(typeof data.error === 'string' ? data.error : 'AI 서비스에서 오류가 발생했습니다.');
        if (!serverStream) {
          const choice = data.choices?.[0];
          if (typeof choice?.delta?.content === 'string' && choice.delta.content) { content += choice.delta.content; output.value = content; }
          if (choice?.finish_reason) { complete = true; truncated = choice.finish_reason === 'length'; }
          return;
        }
        if (typeof data.delta === 'string') { content += data.delta; output.value = content; }
        if (typeof data.remaining === 'number') remaining = data.remaining;
        if (data.done) { complete = true; truncated = !!data.truncated; }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let i;
        while ((i = buffer.indexOf('\n')) >= 0) {
          consume(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
        }
      }
      consume(buffer + decoder.decode());
      if (!complete) throw Error('AI 응답이 중간에 끊겼습니다. 다시 시도하세요.');
      result = { ...context, text: content.replace(/\s+$/, '') };
      output.value = result.text;
      replace.textContent = selected ? '선택 영역 바꾸기' : '문서 전체 바꾸기';
      replace.disabled = !!drive.current()?.readOnly;
      insert.disabled = !!drive.current()?.readOnly;
      discard.disabled = false;
      status.textContent = (truncated ? '결과가 길어 일부만 생성되었습니다. 확인하고 적용하세요.' : '결과를 확인한 뒤 삽입하거나 바꾸기를 누르세요.') +
        (remaining !== null ? ' 오늘 남은 요청: ' + remaining + '회' : ownKey ? ' 내 xAI API 키로 생성했습니다.' : '');
      setView('preview');
    } catch (e) {
      clearResult();
      if (mine.signal.aborted) status.textContent = 'AI 요청을 중지했습니다.';
      else setError(e.message || 'AI 요청에 실패했습니다.');
    } finally {
      if (controller === mine) controller = null;
      output.readOnly = false; stop.hidden = true; update();
    }
  }
  function setError(text) { status.textContent = text; status.dataset.error = '1'; }

  function apply(mode) {
    if (!result || controller) return;
    const snap = editor.snapshot();
    if (snap.generation !== result.generation || (result.ref && !drive.same(result.ref))) {
      setError('다른 문서가 열려 있어 적용할 수 없습니다. 원래 문서에서 다시 요청하세요.'); return;
    }
    if (drive.current()?.readOnly) { setError('읽기 전용 문서입니다.'); return; }
    const value = output.value;
    if (!value.trim()) { setError('적용할 결과가 없습니다.'); return; }

    let start, end, next;
    if (snap.text !== result.original) {
      setError('AI 요청 후 문서가 수정되었습니다. 현재 내용을 보호하기 위해 적용하지 않았습니다. 결과를 복사하거나 다시 요청하세요.');
      return;
    }
    if (mode === 'replace') {
      start = result.start; end = result.end; next = snap.text.slice(0, start) + value + snap.text.slice(end);
    } else {
      const at = result.selected ? result.end : snap.text.length;
      start = end = at;
      const before = snap.text.slice(0, at), after = snap.text.slice(at);
      const lead = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
      const trail = after && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : (after ? '' : '\n');
      next = before + lead + value + trail + after;
    }
    editor.preserve();
    editor.apply(0, snap.text.length, next);
    editor.preserve();
    clearResult();
    status.textContent = mode === 'replace' ? 'AI 결과로 바꿨습니다. 원문에서 Ctrl+Z로 되돌릴 수 있습니다.' : 'AI 결과를 문서에 삽입했습니다.';
    if (matchMedia('(max-width:760px)').matches) close();
    notify('AI 결과를 적용했습니다.');
  }

  toggle = button('AI 문서 도우미', () => panel.hidden ? open() : close(), { icon: 'ai', id: 'btn-ai' });
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'mds-ai');
  T.aiToggle = toggle; T.closeAI = close;
  document.addEventListener('mds-drive-change', update);
  document.addEventListener('mds-drive-logout', () => {
    controller?.abort(); clearResult(); status.textContent = ''; update();
  });
  document.addEventListener('mds-edit', updateTarget);
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); toggle.focus(); } });

  // Keep the selection when pressing a toolbar button.
  update();
})();
