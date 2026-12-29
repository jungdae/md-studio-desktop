'use strict'
// From promo/: npm install --no-save playwright-core && node build.mjs && node tests/web.cjs
// The tests use a fresh browser profile and never download or run the Windows app.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { once } = require('node:events')
const { chromium } = require('playwright-core')

const dist = path.resolve(__dirname, '../dist')
const rules = require('../vercel.json').headers
const headers = [
  ...rules.find(rule => rule.source === '/(.*)').headers,
  ...rules.find(rule => rule.source === '/web/(.*)').headers
]
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.md': 'text/markdown; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.json': 'application/json'
}

let server, browser, origin
before(async () => {
  assert(fs.existsSync(path.join(dist, 'index.html')), 'Run node promo/build.mjs first')
  // Only map regular, built assets. A request never becomes a filesystem path.
  const assets = new Map()
  for (const item of fs.readdirSync(dist, { recursive: true, withFileTypes: true })) {
    const type = types[path.extname(item.name)]
    if (!item.isFile() || !type) continue
    const file = path.join(item.parentPath, item.name)
    const url = '/' + path.relative(dist, file).split(path.sep).join('/')
    assets.set(url, { type, data: fs.readFileSync(file) })
  }
  server = http.createServer((req, res) => {
    const url = req.url.split('?')[0]
    const asset = assets.get(url.endsWith('/') ? url + 'index.html' : url)
    if (!asset || req.method !== 'GET') return res.writeHead(404).end()
    for (const { key, value } of headers) res.setHeader(key, value)
    res.writeHead(200, { 'Content-Type': asset.type }).end(asset.data)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
  } catch {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
  }
})
after(async () => {
  try { await browser?.close() } finally { server?.close() }
})

async function session(t, width = 1440) {
  const context = await browser.newContext({
    baseURL: origin, viewport: { width, height: 880 }, acceptDownloads: false
  })
  context.setDefaultTimeout(10000)
  const errors = []
  context.on('page', page => page.on('pageerror', err => errors.push(err.message)))
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [], 'Unhandled browser exceptions')
  })
  return context
}

async function open(context, route = '/web/') {
  const page = await context.newPage()
  const response = await page.goto(route)
  assert.equal(response.status(), 200, route)
  return page
}

test('모든 상단 메뉴에서 버전 관리와 바로 쓰기만 연결하고 기존 웹 링크를 제거한다', async t => {
  const context = await session(t)
  const home = await open(context, '/')
  const download = await home.locator('a[href*="/releases/download/"][href$=".exe"]').first().getAttribute('href')
  const version = new URL(download).pathname.match(/\/releases\/download\/v(\d+\.\d+\.\d+)\//)?.[1]
  assert.ok(version, 'Expected a versioned GitHub release')
  for (const route of ['/', '/guide/', '/web/', '/versions/']) {
    const page = route === '/' ? home : await open(context, route)
    const header = page.locator('header.mast')
    assert.equal(await header.locator('a[href="/versions/"]').count(), 1, route)
    assert.equal(await header.locator('a[href="/web/"]').count(), 1, route)
    assert.equal(await header.locator('a[href*="md-beryl-eight.vercel.app"]').count(), 0, route)
    assert.doesNotMatch(await header.textContent(), /웹\s*버전\s*열기/)
    if (route === '/versions/') assert.ok((await page.locator('main').innerText()).includes(version))
  }
})

for (const width of [1440, 390]) {
  test(width + 'px에서 원문만 편집되고 미리 보기와 보기 전용 화면은 읽기 전용이다', async t => {
    const page = await open(await session(t, width))
    const input = page.locator('#source')
    const heading = page.locator('#paper h1')
    assert.ok(await input.isVisible() && await input.isEditable())
    await input.fill('# 첫 회의록')
    if (width === 390) await page.click('#tab-preview')
    await heading.filter({ hasText: '첫 회의록' }).waitFor()
    async function verifyReadOnly() {
      await heading.click()
      assert.equal(await heading.evaluate(el => el.isContentEditable), false)
      await page.keyboard.type('preview edit')
      assert.equal(await heading.textContent(), '첫 회의록')
      assert.equal(await input.inputValue(), '# 첫 회의록')
    }
    await verifyReadOnly()
    await page.click('#btn-view')
    assert.ok(await input.isHidden())
    await verifyReadOnly()
    await page.click('#btn-split')
    await input.fill('# 수정한 회의록')
    if (width === 390) await page.click('#tab-preview')
    await heading.filter({ hasText: '수정한 회의록' }).waitFor()
  })
}

test('원문 전체를 선택하고 Shift+Tab을 눌러도 내용이 남는다', async t => {
  const page = await open(await session(t))
  const input = page.locator('#source')
  const text = '한글 문단 보존\n두 번째 문장'
  await input.fill(text)
  await input.selectText()
  await input.press('Shift+Tab')
  assert.equal(await input.inputValue(), text)
})

test('마지막 입력 직후 새로고침해도 초안을 복원한다', async t => {
  const page = await open(await session(t))
  await page.fill('#source', '회의 안건과 마지막 문장')
  // Deliberately reload before delayed autosave can run.
  await page.reload()
  assert.equal(await page.inputValue('#source'), '회의 안건과 마지막 문장')
})

async function saveDraft(page, text) {
  await page.fill('#source', text)
  await page.locator('#save-state').filter({ hasText: '자동 저장됨' }).waitFor({ state: 'attached' })
}

test('샘플 열기를 취소하면 현재 내용과 자동 저장본이 모두 남는다', async t => {
  const page = await open(await session(t))
  const text = '샘플보다 중요한 초안'
  await saveDraft(page, text)
  const answered = page.waitForEvent('dialog').then(async dialog => {
    await dialog.dismiss()
    assert.equal(dialog.type(), 'confirm')
  })
  await Promise.all([answered, page.click('#btn-sample')])
  assert.equal(await page.inputValue('#source'), text)
  await page.reload()
  assert.equal(await page.inputValue('#source'), text)
})

test('파일을 연 뒤에도 기존 초안을 사본으로 다시 열 수 있다', async t => {
  const page = await open(await session(t))
  await saveDraft(page, '파일을 열기 전의 회의록')
  const answer = page.waitForEvent('dialog').then(async dialog => {
    await dialog.accept()
    assert.equal(dialog.type(), 'confirm')
  })
  await Promise.all([answer, page.setInputFiles('#file', {
    name: '계획서.md', mimeType: 'text/markdown', buffer: Buffer.from('이번 주 계획')
  })])
  await page.locator('#doc-name').filter({hasText:'계획서.md'}).waitFor({state:'attached'})
  await page.click('#btn-drafts')
  await page.locator('.draft-open').filter({hasText:'파일을 열기 전의 회의록'}).click()
  assert.equal(await page.inputValue('#source'), '파일을 열기 전의 회의록')
  await saveDraft(page, '사본에서 수정')
  await page.click('#btn-drafts')
  assert.equal(await page.locator('.draft-open').filter({hasText:'파일을 열기 전의 회의록'}).count(), 1)
})

test('업데이트 확인 파일에는 현재 배포 버전과 제목만 포함된다', () => {
  const { version, title } = require('../release.json')
  const latest = fs.readFileSync(path.join(dist, 'latest.json'), 'utf8')
  assert.deepEqual(JSON.parse(latest), { version, title })
  assert.ok(latest.endsWith('\n'))
})

test('앱, 사이트, 버전 이력과 파일 검증 안내가 같은 배포를 가리킨다', async t => {
  const release = require('../release.json')
  assert.equal(release.version, require('../../desktop/package.json').version)
  const context = await session(t)
  const page = await open(context, '/versions/')
  const entries = [release, ...release.history]
  assert.equal(await page.locator('.version-entry').count(), entries.length)
  for (const v of entries) {
    const row = page.locator('[id="v'+v.version+'"]')
    const url = 'https://github.com/jungdae/md-studio-desktop/releases/download/v'+v.version+'/'+v.file
    assert.equal(await row.locator('code').textContent(), v.sha256)
    assert.deepEqual(await row.locator('a[download]').evaluateAll(links=>links.map(a=>a.href)), [url, url+'.sha256'])
  }
  await page.click('.check-guide')
  await page.locator('#verify[open] pre').waitFor()
  assert.ok((await page.locator('#verify').textContent()).includes(release.sha256))
})

test('같은 브라우저의 두 탭이 보기 모드를 바꾸고 새로고침해도 각자 초안을 보존한다', async t => {
  const context = await session(t)
  const a = await open(context)
  await saveDraft(a, 'A 탭 회의록')
  const b = await open(context)
  await saveDraft(b, 'B 탭 계획서')
  await a.click('#btn-view')
  await a.click('#btn-split')
  // Ensure the original delayed mode-change write would have fired before reloading B.
  await new Promise(resolve => setTimeout(resolve, 500))
  await b.reload()
  assert.equal(await b.inputValue('#source'), 'B 탭 계획서')
  await a.reload()
  assert.equal(await a.inputValue('#source'), 'A 탭 회의록')
})
