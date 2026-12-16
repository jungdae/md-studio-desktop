// Markdown -> HTML shaped like the desktop editor's document (Toast UI WYSIWYG output),
// so the shared document/print styles and pagination behave the same.
(() => {
  const md = window.markdownit({ html: false, linkify: false, breaks: false, xhtmlOut: false });
  md.enable(['strikethrough', 'table']);
  const R = md.renderer.rules;

  // Toast UI wraps list item text in <p> and writes table alignment as an align attribute.
  for (const type of ['paragraph_open', 'paragraph_close']) {
    R[type] = (tokens, idx, options, env, self) => {
      const t = tokens[idx];
      if (t.hidden) return type === 'paragraph_open' ? '<p>' : '</p>';
      return self.renderToken(tokens, idx, options);
    };
  }
  const align = tok => {
    const m = /text-align:\s*(left|center|right)/.exec(tok.attrGet('style') || '');
    tok.attrs = (tok.attrs || []).filter(a => a[0] !== 'style');
    if (m) tok.attrSet('align', m[1]);
  };
  for (const type of ['th_open', 'td_open']) R[type] = (tokens, idx, options, env, self) => { align(tokens[idx]); return self.renderToken(tokens, idx, options); };
  for (const type of ['th_close', 'td_close']) R[type] = (tokens, idx) => '</p></' + tokens[idx].tag + '>\n';
  // Cells: open with <p> so the content matches the editor's cell paragraphs.
  for (const type of ['th_open', 'td_open']) {
    const base = R[type];
    R[type] = (tokens, idx, options, env, self) => base(tokens, idx, options, env, self) + '<p>';
  }
  // The desktop editor turns a soft line break inside a block quote into a new paragraph.
  R.softbreak = (tokens, idx, options, env) => env.inQuote ? '</p><p>' : '\n';
  const bqOpen = R.blockquote_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  const bqClose = R.blockquote_close || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  R.blockquote_open = (tokens, idx, options, env, self) => { env.inQuote = (env.inQuote || 0) + 1; return bqOpen(tokens, idx, options, env, self); };
  R.blockquote_close = (tokens, idx, options, env, self) => { env.inQuote--; return bqClose(tokens, idx, options, env, self); };
  R.s_open = () => '<del>';
  R.s_close = () => '</del>';
  R.fence = (tokens, idx) => {
    const t = tokens[idx];
    const lang = (t.info || '').trim().split(/\s+/)[0] || '';
    const attr = lang ? ' data-language="' + md.utils.escapeHtml(lang) + '"' : '';
    let code = t.content;
    if (code.endsWith('\n')) code = code.slice(0, -1);
    return '<div' + attr + ' class="toastui-editor-ww-code-block"><pre><code' + attr + '>' + md.utils.escapeHtml(code) + '</code></pre></div>\n';
  };
  R.code_block = R.fence;
  R.hr = () => '<div><hr></div>\n';

  // Task list items: "- [ ]" / "- [x]" become Toast UI task items.
  md.core.ruler.after('inline', 'mds-task-lists', state => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      if (tokens[i].type !== 'inline' || tokens[i - 1].type !== 'paragraph_open' || tokens[i - 2].type !== 'list_item_open') continue;
      const inline = tokens[i];
      const m = /^\[([ xX])\]\s+/.exec(inline.content);
      if (!m) continue;
      const li = tokens[i - 2];
      const checked = m[1] !== ' ';
      li.attrJoin('class', 'task-list-item' + (checked ? ' checked' : ''));
      li.attrSet('data-task', 'true');
      if (checked) li.attrSet('data-task-checked', 'true');
      inline.content = inline.content.slice(m[0].length);
      const first = inline.children && inline.children[0];
      if (first && first.type === 'text') first.content = first.content.replace(/^\[([ xX])\]\s+/, '');
    }
  });

  window.mdsRender = text => md.render(String(text || '').replace(/\r\n?/g, '\n'));
})();
