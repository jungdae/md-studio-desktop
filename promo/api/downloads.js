'use strict';
// Aggregate public GitHub release download counts. No credentials required.
let cached = null, pending = null;
const TTL = 60 * 60 * 1000;

async function load() {
  let releases = [];
  for (let page = 1; page <= 20; page++) {
    const r = await fetch('https://api.github.com/repos/jungdae/md-studio-desktop/releases?per_page=100&page=' + page, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MD-Studio-website' },
      signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) throw Error('GitHub request failed');
    const data = await r.json();
    if (!Array.isArray(data)) throw Error('Unexpected GitHub response');
    releases.push(...data);
    if (data.length < 100) break;
  }
  let total = 0;
  const versions = {};
  for (const release of releases) {
    if (release.draft) continue;
    let count = 0;
    for (const asset of release.assets || []) {
      if (/\.exe$/i.test(asset.name || '') && Number.isSafeInteger(asset.download_count) && asset.download_count >= 0)
        count += asset.download_count;
    }
    total += count;
    const version = String(release.tag_name || '').replace(/^v/i, '');
    if (version) versions[version] = count;
  }
  return { total, versions, updatedAt: new Date().toISOString() };
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  try {
    if (!cached || Date.now() - cached.time >= TTL) {
      if (!pending) pending = load().then(data => {
        cached = { time: Date.now(), data };
        return cached;
      }).finally(() => { pending = null; });
      await pending;
    }
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=3600');
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(cached.data));
  } catch {
    res.statusCode = 503;
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: '다운로드 횟수를 불러오지 못했습니다.' }));
  }
};
