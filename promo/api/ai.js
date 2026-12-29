'use strict';
// AI document assistant. The xAI key exists only in the server environment.
const MODEL = 'grok-4.20-non-reasoning';
const DAILY_LIMIT = 50;
const MAX_CHARS = 20000;
const MAX_BODY = 100 * 1024;
const CLIENT_ID = '778158766313-jon85akq8d7hkd358o0kio1t5s1o291d.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

const ACTIONS = {
  meeting: '사용자의 메모를 한국어 회의록 마크다운으로 정리하세요. 제목, 일시·장소, 참석자, 안건, 논의 내용, 결정 사항, 할 일(담당자·기한 표)을 포함하세요. 메모에 없는 사실은 지어내지 말고 확인 필요로 표시하세요.',
  report: '사용자의 메모를 한국어 업무보고 마크다운으로 정리하세요. 제목, 보고 요약, 추진 내용, 주요 결과, 문제점, 향후 계획을 포함하세요. 메모에 없는 사실은 지어내지 마세요.',
  polish: '원문의 의미와 언어, 마크다운 구조를 유지하면서 문장을 자연스럽고 명확하게 다듬으세요.',
  summary: '원문의 핵심 내용을 한국어 마크다운 요약으로 간결하게 작성하세요.',
  table: '주어진 내용을 한국어 또는 원문의 언어로 적절한 열이 있는 마크다운 표로 변환하세요. 마크다운 표만 반환하세요.',
  free: '사용자의 요청에 따라 문서 작성을 도와주세요.'
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function dayKey(now = Date.now()) {
  return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
async function readBody(req) {
  if (Number(req.headers['content-length'] || 0) > MAX_BODY) throw new HttpError(413, '요청이 너무 큽니다.');
  if (req.body !== undefined) {
    let b = req.body;
    try {
      if (Buffer.isBuffer(b)) b = b.toString('utf8');
      const raw = typeof b === 'string' ? b : JSON.stringify(b);
      if (Buffer.byteLength(raw || '') > MAX_BODY) throw new HttpError(413, '요청이 너무 큽니다.');
      return typeof b === 'string' ? JSON.parse(b) : b;
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(400, '요청 형식이 올바르지 않습니다.');
    }
  }
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BODY) throw new HttpError(413, '요청이 너무 큽니다.');
    chunks.push(buf);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, '요청 형식이 올바르지 않습니다.'); }
}

function createHandler(options = {}) {
  const usage = new Map();
  const active = new Set();
  const env = options.env || process.env;
  const doFetch = options.fetch || ((...args) => fetch(...args));

  async function consume(account) {
    const day = dayKey();
    const id = day + ':' + account;
    const redisUrl = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
    const redisToken = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
    let count;
    if (redisUrl && redisToken) {
      const hashed = require('node:crypto').createHash('sha256').update(id).digest('hex');
      const key = 'mdstudio:ai:' + hashed;
      let r;
      try {
        r = await doFetch(redisUrl, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + redisToken, 'Content-Type': 'application/json' },
          body: JSON.stringify(['EVAL', "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],172800) end; return n", 1, key]),
          signal: AbortSignal.timeout(5000)
        });
        if (!r.ok) throw Error('redis');
        const data = await r.json();
        count = Number(data.result);
        if (!Number.isFinite(count) || count < 1) throw Error('redis');
      } catch { throw new HttpError(503, 'AI 사용량 확인에 실패했습니다. 잠시 후 다시 시도하세요.'); }
    } else {
      for (const k of usage.keys()) if (!k.startsWith(day + ':')) usage.delete(k);
      count = (usage.get(id) || 0) + 1;
      if (count > DAILY_LIMIT) throw new HttpError(429, '오늘 사용할 수 있는 AI 요청 ' + DAILY_LIMIT + '회를 모두 사용했습니다. 한국 시간 자정에 초기화됩니다.');
      usage.set(id, count);
    }
    if (count > DAILY_LIMIT) throw new HttpError(429, '오늘 사용할 수 있는 AI 요청 ' + DAILY_LIMIT + '회를 모두 사용했습니다. 한국 시간 자정에 초기화됩니다.');
    return DAILY_LIMIT - count;
  }

  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, data) => {
      if (res.writableEnded) return;
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(data));
    };
    let account = null, controller = null, timeout = null;
    const apiKey = env.XAI_API_KEY || '';
    let redactKey = '';
    const safe = s => { let out = String(s); for (const k of [apiKey, redactKey]) if (k) out = out.split(k).join('[redacted]'); return out; };
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        throw new HttpError(405, 'POST 요청만 지원합니다.');
      }
      const origin = req.headers.origin;
      if (origin) {
        let host = '';
        try { host = new URL(origin).host; } catch {}
        if (!host || host !== req.headers.host) throw new HttpError(403, '허용되지 않은 요청입니다.');
      }

      // A user's own xAI key: used for this request only, never logged or stored.
      // With a user key, Google login and the shared daily quota are not required.
      const userKeyHeader = req.headers['x-user-xai-key'];
      const userKey = typeof userKeyHeader === 'string' ? userKeyHeader.trim() : '';
      if (userKeyHeader !== undefined && (!userKey || !/^[\x21-\x7e]{8,512}$/.test(userKey)))
        throw new HttpError(400, 'AI 설정에 입력한 xAI API 키 형식이 올바르지 않습니다. 키를 다시 확인해 주세요.');

      if (userKey) {
        account = null;
      } else {
      const auth = String(req.headers.authorization || '');
      const match = /^Bearer ([A-Za-z0-9._~+\/-]{1,4096}=*)$/.exec(auth);
      if (!match) throw new HttpError(401, 'AI 문서 도우미를 사용하려면 Google 로그인이 필요합니다. AI 설정에서 내 xAI API 키를 넣어도 사용할 수 있습니다.');

      // Only a separate local test server can construct a handler with this option.
      // It is always ignored on Vercel.
      const localBypass = options.localTest === true && !process.env.VERCEL && !process.env.VERCEL_ENV &&
        !env.VERCEL && !env.VERCEL_ENV && match[1] === 'local-synthetic-test';
      if (localBypass) account = 'local-synthetic-test';
      else {
        let info, response;
        try {
          response = await doFetch('https://oauth2.googleapis.com/tokeninfo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ access_token: match[1] }).toString(),
            signal: AbortSignal.timeout(8000)
          });
        } catch { throw new HttpError(503, 'Google 로그인을 확인하지 못했습니다. 잠시 후 다시 시도하세요.'); }
        if (!response.ok) {
          if (response.status >= 500) throw new HttpError(503, 'Google 로그인을 확인하지 못했습니다. 잠시 후 다시 시도하세요.');
          throw new HttpError(401, 'Google 로그인이 만료되었거나 유효하지 않습니다. 다시 로그인하세요.');
        }
        try { info = await response.json(); } catch { throw new HttpError(401, 'Google 로그인을 확인하지 못했습니다.'); }
        const client = String(env.MD_STUDIO_GOOGLE_CLIENT_ID || CLIENT_ID).trim();
        const audienceOk = (info.aud === client || info.azp === client) &&
          (!info.aud || info.aud === client) && (!info.azp || info.azp === client);
        const scopes = Array.isArray(info.scope) ? info.scope.map(String) : String(info.scope || '').split(/\s+/);
        const expiresIn = info.expires_in !== undefined ? Number(info.expires_in) :
          (info.exp !== undefined ? Number(info.exp) - Date.now() / 1000 : NaN);
        if (!audienceOk || !(expiresIn > 0) || !scopes.includes(SCOPE)) {
          throw new HttpError(401, '이 앱에서 발급된 유효한 Google 로그인이 필요합니다.');
        }
        // Tokens issued with only the drive.file scope carry no sub/user_id in tokeninfo,
        // so identify the account through Drive's about endpoint, which drive.file allows.
        let user = info.sub || info.user_id;
        if (!user) {
          let about;
          try {
            about = await doFetch('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)', {
              headers: { Authorization: 'Bearer ' + match[1] },
              signal: AbortSignal.timeout(8000)
            });
          } catch { throw new HttpError(503, 'Google 로그인을 확인하지 못했습니다. 잠시 후 다시 시도하세요.'); }
          if (!about.ok) {
            if (about.status >= 500) throw new HttpError(503, 'Google 로그인을 확인하지 못했습니다. 잠시 후 다시 시도하세요.');
            throw new HttpError(401, 'Google 로그인이 만료되었거나 유효하지 않습니다. 다시 로그인하세요.');
          }
          try { user = (await about.json())?.user?.permissionId; } catch { user = null; }
        }
        if (!user) throw new HttpError(401, 'Google 계정을 확인하지 못했습니다. 다시 로그인하세요.');
        account = String(user);
      }
      }

      if (!/^application\/json\b/i.test(String(req.headers['content-type'] || '')))
        throw new HttpError(415, 'JSON 요청만 지원합니다.');
      const body = await readBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, '요청 형식이 올바르지 않습니다.');
      const { action } = body;
      const text = body.text === undefined ? '' : body.text;
      const prompt = body.prompt === undefined ? '' : body.prompt;
      if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIONS, action) ||
          typeof text !== 'string' || typeof prompt !== 'string')
        throw new HttpError(400, '요청 형식이 올바르지 않습니다.');
      if (text.length + prompt.length > MAX_CHARS) throw new HttpError(413, '한 번에 보낼 수 있는 내용은 요청 문구를 포함해 최대 20,000자입니다. 일부 텍스트를 선택해 주세요.');
      if (action === 'free' && !prompt.trim()) throw new HttpError(400, 'AI에게 요청할 내용을 입력하세요.');
      if (action !== 'free' && !text.trim()) throw new HttpError(400, 'AI로 처리할 문서 내용이 없습니다.');
      const requestKey = userKey || apiKey;
      redactKey = userKey;
      if (!requestKey) throw new HttpError(503, 'AI 기능이 아직 설정되지 않았습니다. AI 설정에서 내 xAI API 키를 넣어 사용할 수 있습니다.');
      if (account && active.has(account)) {
        account = null;
        throw new HttpError(429, '진행 중인 AI 요청이 끝난 뒤 다시 시도하세요.');
      }
      if (account) active.add(account);
      const remaining = account ? await consume(account) : null;

      controller = new AbortController();
      timeout = setTimeout(() => controller.abort(), 55000);
      res.on('close', () => { if (!res.writableEnded) controller.abort(); });
      const system = '당신은 MD Studio의 문서 작성 도우미입니다. 결과는 마크다운으로만 반환하고, 전체를 코드 블록으로 감싸지 마세요. ' +
        '이미지 URL이나 마크다운 링크는 요청에서 명시하지 않는 한 가능한 한 유지하세요. ' +
        ACTIONS[action];
      const userContent = JSON.stringify({ document: text, ...(prompt.trim() ? { request: prompt } : {}) });
      const upstream = await doFetch('https://api.x.ai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + requestKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: MODEL, stream: true, max_tokens: 3000,
          messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }]
        }),
        signal: controller.signal
      });
      if (!upstream.ok || !upstream.body) {
        try { await upstream.body?.cancel(); } catch {}
        if (upstream.status === 429) throw new HttpError(429, 'AI 서비스 요청이 많습니다. 잠시 후 다시 시도하세요.');
        if (userKey && (upstream.status === 400 || upstream.status === 401 || upstream.status === 403))
          throw new HttpError(401, '내 xAI API 키가 올바르지 않거나 사용할 수 없습니다. AI 설정에서 키를 확인해 주세요.');
        throw new HttpError(502, 'AI 서비스에서 응답을 받지 못했습니다. 잠시 후 다시 시도하세요.');
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      const write = obj => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(obj) + '\n'); };
      if (remaining !== null) write({ remaining, limit: DAILY_LIMIT });
      else write({ userKey: true });
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '', done = false, truncated = false, generated = '';
      function line(raw) {
        const l = raw.trim();
        if (!l.startsWith('data:')) return;
        const data = l.slice(5).trim();
        if (!data) return;
        if (data === '[DONE]') { done = true; return; }
        const parsed = JSON.parse(data);
        if (parsed.error) throw Error('upstream');
        const choice = parsed.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === 'string' && delta) {
          generated += delta;
          write({ delta: safe(delta) });
        }
        if (choice?.finish_reason) {
          done = true;
          if (choice.finish_reason === 'length') truncated = true;
        }
      }
      while (true) {
        const { value, done: ended } = await reader.read();
        if (ended) break;
        buffer += decoder.decode(value, { stream: true });
        let i;
        while ((i = buffer.indexOf('\n')) >= 0) {
          line(buffer.slice(0, i));
          buffer = buffer.slice(i + 1);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) line(buffer);
      if (!done) throw Error('incomplete');
      if (!generated.trim()) write({ error: 'AI가 빈 결과를 반환했습니다. 다시 시도하세요.' });
      else write({ done: true, truncated });
      res.end();
    } catch (e) {
      const status = e instanceof HttpError ? e.status : (controller?.signal.aborted ? 504 : 500);
      const message = e instanceof HttpError ? e.message :
        (status === 504 ? 'AI 응답 시간이 초과되었거나 요청이 취소되었습니다.' : 'AI 요청을 처리하지 못했습니다. 다시 시도하세요.');
      if (res.headersSent) {
        if (!res.writableEnded && !res.destroyed) {
          res.write(JSON.stringify({ error: message }) + '\n');
          res.end();
        }
      } else send(status, { error: message });
    } finally {
      if (timeout) clearTimeout(timeout);
      if (account) active.delete(account);
    }
  };
}

const handler = createHandler();
module.exports = handler;
module.exports.createHandler = createHandler;
module.exports.MODEL = MODEL;
