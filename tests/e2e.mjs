// 端對端測試：在無頭 Chrome 裡用手機尺寸操作整個 App
// 用法：npm test（需要 Chrome；路徑可用 CHROME_PATH 指定）
// 雲端部分用「模擬的 Supabase」，不會碰到真的資料庫
import puppeteer from 'puppeteer-core'
import { execSync } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const FIX = f => path.join(ROOT, 'tests/fixtures', f)
const OUT = path.join(ROOT, '.test-dist')
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'
const VIEWPORTS = [
  { name: 'iPhone', width: 390, height: 844, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
  { name: 'Android', width: 412, height: 915, ua: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' }
]

// ---------- 小工具 ----------
let pass = 0, fail = 0
const ok = (cond, msg) => { cond ? pass++ : fail++; console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`) }
const wait = ms => new Promise(r => setTimeout(r, ms))
const text = (p, sel) => p.$eval(sel, e => e.textContent.trim())
const shown = (p, sel) => p.$eval(sel, e => !e.hidden && !e.closest('[hidden]') && e.getBoundingClientRect().width > 0)
const idb = p => p.evaluate(() => new Promise(ok => { const q = indexedDB.open('photo-map'); q.onsuccess = () => { const t = q.result.transaction('photos').objectStore('photos').getAll(); t.onsuccess = () => ok(t.result) } }))

// ---------- 打包兩個版本：單機版、雲端版（指向假的 Supabase） ----------
console.log('打包中…')
execSync(`npx vite build --outDir ${OUT}/local/photo-map --emptyOutDir`, { cwd: ROOT, stdio: 'ignore', env: { ...process.env, VITE_SUPABASE_URL: '', VITE_SUPABASE_KEY: '', VITE_EXPOSE_MAP: '1' } })
execSync(`npx vite build --outDir ${OUT}/cloud/photo-map --emptyOutDir`, { cwd: ROOT, stdio: 'ignore', env: { ...process.env, VITE_SUPABASE_URL: 'https://fake.supabase.co', VITE_SUPABASE_KEY: 'sb_publishable_test', VITE_EXPOSE_MAP: '1' } })

function serve(dir, port) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }
  return new Promise(r => {
    const s = http.createServer((req, res) => {
      let f = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
      if (f.endsWith('/')) f += 'index.html'
      fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); res.end() } else { res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(d) } })
    }).listen(port, () => r(s))
  })
}
const servers = [await serve(`${OUT}/local`, 4181), await serve(`${OUT}/cloud`, 4182)]

// ---------- 模擬的 Supabase（照 schema.sql 的權限規則簡化） ----------
const ME = '22222222-2222-2222-2222-222222222222', YIRU = '11111111-1111-1111-1111-111111111111', STRANGER = '33333333-3333-3333-3333-333333333333'
function makeRemote() {
  return {
    profiles: [
      { id: ME, display_name: '佑濬', color: '#4da3ff', invite_code: 'BBBBBBBBBB', avatar_url: null },
      { id: YIRU, display_name: '羿茹', color: '#3ccf8e', invite_code: 'AAAAAAAAAA', avatar_url: null },
      { id: STRANGER, display_name: '路人', color: '#ffcc33', invite_code: 'CCCCCCCCCC', avatar_url: null }
    ],
    friends: [],   // [a, b]
    photos: [
      { id: 'aaaaaaaa-0000-0000-0000-000000000001', owner_id: YIRU, taken_at: '2026-12-01T09:00:00Z', lat: 24.15, lng: 120.67, location_source: 'exif', address: '臺中市西區', note: '夕陽', camera: 'Sony A7', lens: null, f_number: 8, exposure: 0.004, iso: 100, focal_length: 35, width: 100, height: 100, image_path: YIRU + '/a1.jpg', thumb_path: YIRU + '/a1_t.jpg', visibility: 'friends', pin_icon: 'heart', created_at: '2026-12-01T09:00:00Z' },
      { id: 'aaaaaaaa-0000-0000-0000-000000000002', owner_id: YIRU, taken_at: '2026-12-02T09:00:00Z', lat: 24.2, lng: 120.7, location_source: 'exif', address: null, note: '', camera: null, lens: null, f_number: null, exposure: null, iso: null, focal_length: null, width: 100, height: 100, image_path: YIRU + '/a2.jpg', thumb_path: YIRU + '/a2_t.jpg', visibility: 'private', created_at: '2026-12-02T09:00:00Z' },
      { id: 'cccccccc-0000-0000-0000-000000000001', owner_id: STRANGER, taken_at: '2026-12-03T09:00:00Z', lat: 23, lng: 120.2, location_source: 'exif', address: null, note: '', camera: null, lens: null, f_number: null, exposure: null, iso: null, focal_length: null, width: 100, height: 100, image_path: STRANGER + '/c1.jpg', thumb_path: STRANGER + '/c1_t.jpg', visibility: 'friends', created_at: '2026-12-03T09:00:00Z' }
    ],
    shares: [], files: new Set([YIRU + '/a1.jpg', YIRU + '/a1_t.jpg']), log: [], failUploads: 0
  }
}
const areFriends = (R, a, b) => R.friends.some(([x, y]) => (x === a && y === b) || (x === b && y === a))
const canSee = (R, uid, p) => p.owner_id === uid || (p.visibility === 'friends' && areFriends(R, uid, p.owner_id))
const jpg = fs.readFileSync(FIX('nogps.jpg'))

async function attachMocks(page, R, uid) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
  const json = (r, body, status = 200) => r.respond({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) })
  await page.setRequestInterception(true)
  page.on('request', r => {
    const u = new URL(r.url()), m = r.method()
    if (u.hostname === 'tiles.openfreemap.org') return u.pathname.startsWith('/styles') ? json(r, { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#cfd6dd' } }] }) : r.respond({ status: 404, headers: cors, body: '' })
    if (u.hostname === 'nominatim.openstreetmap.org' && u.pathname === '/search') return json(r, u.searchParams.get('q').includes('不存在') ? [] : [{ lat: '25.0478', lon: '121.5170', name: '臺北車站', address: { city: '臺北市', suburb: '中正區', road: '忠孝西路一段' } }])
    if (u.hostname === 'nominatim.openstreetmap.org') return json(r, { name: '', address: { city: '臺北市', suburb: '大安區', road: '忠孝東路四段', house_number: '1號' } })
    if (u.hostname !== 'fake.supabase.co') return r.continue()
    if (m === 'OPTIONS') return r.respond({ status: 204, headers: cors, body: '' })
    const p = u.pathname, body = r.postData() ? JSON.parse(r.postData()) : null, q = k => u.searchParams.get(k)?.replace(/^eq\./, '')
    R.log.push(`${m} ${p}`)
    const who = uid()
    if (p.startsWith('/rest/') && !who && !p.includes('get_share')) return json(r, { message: 'permission denied' }, 401)
    if (p === '/rest/v1/photos' && R.noPinCol && body && [].concat(body).some(x => 'pin_icon' in x)) return json(r, { code: 'PGRST204', message: "Could not find the 'pin_icon' column of 'photos' in the schema cache" }, 400)
    if (p === '/rest/v1/photos') {
      if (m === 'GET') return json(r, R.photos.filter(x => canSee(R, who, x)))
      if (m === 'POST') { for (const x of [].concat(body)) { if (x.owner_id !== who) return json(r, { message: 'new row violates row-level security policy' }, 403); R.photos = R.photos.filter(y => y.id !== x.id); R.photos.push({ ...x }) } return json(r, [], 201) }
      if (m === 'PATCH') { const x = R.photos.find(y => y.id === q('id') && y.owner_id === who); if (x) Object.assign(x, body); return json(r, []) }
      if (m === 'DELETE') { R.photos = R.photos.filter(y => !(y.id === q('id') && y.owner_id === who)); return json(r, []) }
    }
    if (p === '/rest/v1/profiles' && m === 'PATCH') { const x = R.profiles.find(y => y.id === q('id') && y.id === who); if (x) Object.assign(x, body); return json(r, []) }
    if (p === '/rest/v1/profiles') return json(r, R.profiles.filter(x => x.id === who || areFriends(R, who, x.id)))
    if (p === '/rest/v1/friendships' && m === 'DELETE') { R.friends = R.friends.filter(([a, b]) => !((a === q('user_a') && b === q('user_b')) || (b === q('user_a') && a === q('user_b')))); return json(r, []) }
    if (p === '/rest/v1/rpc/add_friend') {
      const t = R.profiles.find(x => x.invite_code === String(body.code).trim().toUpperCase())
      if (!t) return json(r, null)   // 跟真的資料庫一樣：找不到回傳空值
      if (t.id === who) return json(r, { message: '這是你自己的邀請碼' }, 400)
      if (!areFriends(R, who, t.id)) R.friends.push([who, t.id])
      return json(r, t)
    }
    if (p === '/rest/v1/shares' && m === 'GET') { const s = R.shares.find(x => x.photo_id === q('photo_id') && x.created_by === who); return json(r, s ? { token: s.token } : null, s ? 200 : 406) }
    if (p === '/rest/v1/shares' && m === 'POST') {
      const ph = R.photos.find(x => x.id === body.photo_id)
      if (!ph || ph.visibility !== 'friends' || !canSee(R, who, ph)) return json(r, { message: 'new row violates row-level security policy' }, 403)
      const s = { token: 'tok' + (R.shares.length + 1), photo_id: body.photo_id, created_by: who }; R.shares.push(s); return json(r, { token: s.token }, 201)
    }
    if (p === '/auth/v1/logout') return r.respond({ status: 204, headers: cors, body: '' })
    if (p === '/rest/v1/rpc/regenerate_invite_code' && R.oldSchema) return json(r, { code: 'PGRST202', message: 'Could not find the function public.regenerate_invite_code without parameters in the schema cache' }, 404)
    if (p === '/rest/v1/rpc/regenerate_invite_code') { const me = R.profiles.find(x => x.id === who); me.invite_code = 'NEWCODE001'; return json(r, me.invite_code) }
    if (p === '/rest/v1/rpc/delete_my_account') {
      R.deleted = who; R.photos = R.photos.filter(x => x.owner_id !== who); R.profiles = R.profiles.filter(x => x.id !== who)
      R.friends = R.friends.filter(f => !f.includes(who)); return json(r, null)
    }
    if (p === '/rest/v1/app_settings') return json(r, R.geocodeOff ? { value: false } : { value: true })
    if (p === '/storage/v1/object/list/photos') {
      const pre = body.prefix.replace(/\/$/, '') + '/'
      return json(r, [...R.files].filter(f => f.startsWith(pre)).slice(0, body.limit || 100).map(f => ({ name: f.slice(pre.length), id: f })))
    }
    if (p === '/rest/v1/rpc/get_share') {
      const s = R.shares.find(x => x.token === body.t), ph = s && R.photos.find(x => x.id === s.photo_id && x.visibility === 'friends')
      return json(r, ph ? { ...ph, owner_name: R.profiles.find(x => x.id === ph.owner_id)?.display_name } : null)
    }
    if (p.startsWith('/storage/v1/object')) {
      const key = decodeURIComponent(p.replace(/^\/storage\/v1\/object\/(authenticated\/)?photos\//, ''))
      if (m === 'POST') {
        if (R.failUploads > 0) { R.failUploads--; return json(r, { statusCode: '500', error: 'boom', message: 'Internal error' }, 500) }
        if (!key.startsWith(who + '/')) return json(r, { statusCode: '403', message: 'new row violates row-level security policy' }, 400)
        if (R.files.has(key) && r.headers()['x-upsert'] !== 'true') return json(r, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, 400)
        R.files.add(key); return json(r, { Key: 'photos/' + key })
      }
      if (m === 'GET') return r.respond({ status: 200, contentType: 'image/jpeg', headers: cors, body: jpg })
      if (m === 'DELETE') { for (const k of body?.prefixes || []) R.files.delete(k); return json(r, []) }
    }
    return json(r, { message: `unmocked ${m} ${p}` }, 404)
  })
}

async function newPage(browser, vp) {
  const page = await (await browser.createBrowserContext()).newPage()   // 每頁各自獨立的儲存空間，像不同的手機
  await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await page.setUserAgent(vp.ua)
  page.errors = []
  page.on('pageerror', e => page.errors.push(e.message))
  return page
}
async function importFiles(page, files) {
  const [ch] = await Promise.all([page.waitForFileChooser(), page.click('#btn-add')])
  await ch.accept(files)
  await page.waitForFunction(n => document.querySelectorAll('#i-list .item').length === n || document.querySelector('#i-title')?.textContent.startsWith('匯入'), { timeout: 20000 }, files.length)
  await wait(300)
}
const project = (page, lng, lat) => page.evaluate((lng, lat) => { const q = window.__map.project([lng, lat]); return [q.x, q.y] }, lng, lat)
// 等地圖移動、畫完（GitHub 的機器比較慢，圖釘還沒畫出來就點會點不到）
const mapIdle = page => page.evaluate(() => new Promise(ok => {
  const m = window.__map
  if (m.loaded() && !m.isMoving() && m.areTilesLoaded()) return ok()
  const t = setTimeout(ok, 5000); m.once('idle', () => { clearTimeout(t); ok() })
}))
async function tapMap(page, lng, lat) { await mapIdle(page); const [x, y] = await project(page, lng, lat); await page.mouse.click(x, y); await wait(700) }
async function layoutOk(page) {
  return page.evaluate(() => {
    const vis = [...document.querySelectorAll('#topbar .chip')].filter(e => !e.hidden)
    const rects = vis.map(e => e.getBoundingClientRect())
    const inside = rects.every(r => r.left >= 0 && r.right <= innerWidth && r.top >= 0)
    const overlap = rects.some((a, i) => rects.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom))
    return inside && !overlap
  })
}

const browser = await puppeteer.launch({ protocolTimeout: 60000, executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })

for (const vp of VIEWPORTS) {
  // ============ 單機模式 ============
  console.log(`\n[${vp.name}] 單機模式`)
  {
    const page = await newPage(browser, vp)
    await attachMocks(page, makeRemote(), () => null)
    await page.goto('http://localhost:4181/photo-map/', { waitUntil: 'networkidle0' }); await wait(800)
    ok((await text(page, '#count')).includes('還沒有照片'), '空的時候提示按＋匯入')
    await page.click('#btn-add')
    ok(await shown(page, '#sheet-tip'), '第一次匯入先顯示「打開位置」提示')
    const [ch] = await Promise.all([page.waitForFileChooser(), page.click('#tip-ok')])
    await ch.accept([FIX('gps.jpg'), FIX('nogps.jpg'), FIX('not-image.jpg')])
    await page.waitForFunction(() => document.querySelector('#i-title').textContent.startsWith('匯入'), { timeout: 20000 })
    const rows = await page.$$eval('#i-list .item .meta', es => es.map(e => e.innerText))
    ok(rows.length === 2, '壞掉的檔案被略過，其他照片照常匯入')
    ok(rows.some(r => r.includes('有 GPS')) && rows.some(r => r.includes('沒有位置')), '分辨有 GPS／沒有位置')
    ok(await shown(page, '#i-hint'), '有照片沒位置時出現提示')
    ok(rows.some(r => r.includes('Apple iPhone 15 Pro')) && rows.some(r => r.includes('沒有相機資訊')), '匯入時就看得出哪張有相機資訊')
    await page.click('#i-list .item .btn')
    ok(await shown(page, '#pick-banner'), '按「在地圖上點」進入選位置模式')
    await page.mouse.click(vp.width / 2, vp.height / 2); await wait(300)
    ok((await page.$$eval('#i-list .meta', es => es.map(e => e.innerText).join())).includes('已手動放位置'), '點地圖後位置放好')
    // 改用輸入地址放位置
    await page.click('#i-list .item .btn')
    ok(await shown(page, '#pick-q'), '選位置時有輸入地址的欄位')
    await page.type('#pick-q', '不存在的地方'); await page.keyboard.press('Enter'); await wait(1500)
    ok((await text(page, '#pick-results')).includes('找不到'), '找不到地址時有說明')
    await page.$eval('#pick-q', e => (e.value = '')); await page.type('#pick-q', '台北車站'); await page.click('#pick-search .btn'); await wait(1500)
    ok((await page.$$('#pick-results button')).length === 1 && (await text(page, '#pick-results button')).includes('臺北車站'), '輸入地址會列出找到的地點')
    await page.click('#pick-results button'); await wait(500)
    ok(!(await shown(page, '#pick-banner')) && await shown(page, '#sheet-import'), '選了地點就放好，回到匯入畫面')
    await page.click('#i-save'); await wait(2500)
    ok((await text(page, '#count')) === '2 張', '存檔後地圖顯示 2 張')
    ok(await layoutOk(page), '上方按鈕不重疊、不超出畫面')
    await tapMap(page, 121.553333, 25.041667)
    ok(await shown(page, '#sheet-photo'), '點圖釘打開照片卡')
    ok((await text(page, '#p-exif')).includes('f/1.8'), '照片卡顯示相機參數')
    ok((await text(page, '#p-exif')).includes('位置：照片裡的 GPS'), '照片卡說明位置來自照片 GPS')
    ok((await text(page, '#p-addr')).endsWith('忠孝東路四段1號'), '自動反查地址（門牌不會出現「號號」）')
    ok((await page.$eval('#p-nav-google', e => e.href)).includes('destination=25.04'), 'Google 導航連結正確')
    ok(await page.$eval('#p-share', e => e.hidden), '單機模式不顯示分享')
    await page.type('#p-note', '晨光')
    await page.$eval('#p-note', e => e.dispatchEvent(new Event('change'))); await wait(300)
    // 用手指拖上方把手：拖一點點會彈回，拖到底會收起
    const dragGrab = async (sheet, dist) => {
      const b = await page.$eval(sheet + ' .grab', e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })
      await page.touchscreen.touchStart(b[0], b[1])
      for (let i = 1; i <= 6; i++) { await page.touchscreen.touchMove(b[0], b[1] + dist * i / 6); await wait(30) }
      await page.touchscreen.touchEnd(); await wait(400)
    }
    await dragGrab('#sheet-photo', 30)
    ok(await shown(page, '#sheet-photo'), '把手只拖一點點，面板彈回不收起')
    await dragGrab('#sheet-photo', 250)
    ok(!(await shown(page, '#sheet-photo')), '把手往下拖，照片面板收起')
    await tapMap(page, 121.553333, 25.041667)
    // 內容在最上面時，從面板中間（照片上）往下拉也能收起
    const dragAt = async (sel, dist) => {
      const b = await page.$eval(sel, e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, Math.max(r.y + 20, Math.min(r.y + r.height / 2, innerHeight - 300))] })
      await page.touchscreen.touchStart(b[0], b[1])
      for (let i = 1; i <= 8; i++) { await page.touchscreen.touchMove(b[0], b[1] + dist * i / 8); await wait(30) }
      await page.touchscreen.touchEnd(); await wait(400)
    }
    await dragAt('#p-img', 40)
    ok(await shown(page, '#sheet-photo'), '從照片上往下拉一點點，面板彈回不收起')
    await dragAt('#p-img', 250)
    ok(!(await shown(page, '#sheet-photo')), '內容在最上面時，從照片上往下拉就收起面板')
    await tapMap(page, 121.553333, 25.041667)
    const scrollable = await page.$eval('#sheet-photo', e => { e.scrollTop = 150; return e.scrollTop })
    if (scrollable > 0) {
      await dragAt('#p-exif', 120)
      ok(await shown(page, '#sheet-photo') && await page.$eval('#sheet-photo', e => e.scrollTop < 150), '內容還沒捲到最上面時，往下拉是捲動內容，不會收起')
    }
    // 沒有 EXIF 的照片：照片卡明講沒有相機資訊，不是整塊空白
    await page.click('#p-close')
    const manual = (await idb(page)).find(p => p.locationSource === 'manual')
    ok(Math.abs(manual.lat - 25.0478) < 1e-6 && Math.abs(manual.lng - 121.517) < 1e-6, '用地址放的位置有存下來')
    await page.evaluate(([lng, lat]) => window.__map.jumpTo({ center: [lng, lat], zoom: 18 }), [manual.lng, manual.lat]); await wait(800)
    await tapMap(page, manual.lng, manual.lat)
    const ex = await text(page, '#p-exif')
    ok(ex.includes('沒有相機資訊') && ex.includes('手動放在地圖上'), '沒有 EXIF 的照片顯示「沒有相機資訊」和位置來源')
    await page.click('#p-close')
    await page.click('#btn-filter'); await wait(200); await dragGrab('#sheet-filter', 250)
    ok(!(await shown(page, '#sheet-filter')), '日期面板也能往下拖收起')
    await page.click('#btn-filter'); await page.$eval('#f-from', e => (e.value = '2026-12-11')); await page.click('#f-apply'); await wait(300)
    ok((await text(page, '#count')) === '1 張 / 共 2', '日期篩選生效')
    ok(await shown(page, '#why'), '被篩掉時說明原因')
    await page.click('#why-reset'); await wait(300)
    ok((await text(page, '#count')) === '2 張', '「全部顯示」恢復')
    await page.reload({ waitUntil: 'networkidle0' }); await wait(1500)
    ok((await text(page, '#count')) === '2 張', '重新整理後照片還在')
    ok((await idb(page)).some(p => p.note === '晨光'), '備註有存下來')
    // 刪除
    page.on('dialog', d => d.accept())
    await tapMap(page, 121.553333, 25.041667)
    await page.click('#p-delete'); await wait(500)
    ok((await text(page, '#count')) === '1 張', '刪除照片')
    ok(!page.errors.length, '沒有程式錯誤 ' + page.errors.join('; '))
    await page.browserContext().close()
  }

  // ============ 雲端模式 ============
  console.log(`\n[${vp.name}] 雲端模式（模擬 Supabase）`)
  {
    const R = makeRemote()
    let uid = null
    const page = await newPage(browser, vp)
    await attachMocks(page, R, () => uid)
    page.on('dialog', d => d.accept())
    await page.goto('http://localhost:4182/photo-map/', { waitUntil: 'networkidle0' }); await wait(600)
    ok(await shown(page, '#login'), '沒登入時顯示 Google 登入畫面')
    uid = ME
    await page.evaluate(id => { localStorage.setItem('tipSeen', '1'); localStorage.setItem('sb-fake-auth-token', JSON.stringify({ access_token: 'x.eyJzdWIiOiJ4In0.x', refresh_token: 'r', token_type: 'bearer', expires_in: 360000, expires_at: Math.floor(Date.now() / 1000) + 360000, user: { id, aud: 'authenticated', role: 'authenticated' } })) }, ME)
    await page.reload({ waitUntil: 'networkidle0' }); await wait(2000)
    ok(!(await shown(page, '#login')), '登入後進入地圖')
    ok((await text(page, '#count')).includes('還沒有照片'), '還不是好友時，看不到別人的照片')
    // 加好友
    await page.click('#btn-me'); await wait(300)
    ok((await text(page, '#me-code')) === 'BBBBBBBBBB', '顯示自己的邀請碼')
    await page.type('#me-add-code', 'bbbbbbbbbb'); await page.click('#me-add'); await wait(600)
    ok((await text(page, '#toast')).includes('自己的邀請碼'), '輸入自己的邀請碼會被擋')
    await page.$eval('#me-add-code', e => (e.value = '')); await page.type('#me-add-code', 'ffffffffff'); await page.click('#me-add'); await wait(600)
    ok((await text(page, '#toast')).includes('找不到'), '錯的邀請碼提示找不到')
    await page.$eval('#me-add-code', e => (e.value = '')); await page.type('#me-add-code', 'A1B2C3'); await page.click('#me-add'); await wait(400)
    ok((await text(page, '#toast')).includes('舊的 6 碼'), '輸入舊的 6 碼邀請碼會說明已失效')
    await page.$eval('#me-add-code', e => (e.value = '')); await page.type('#me-add-code', 'ABC'); await page.click('#me-add'); await wait(400)
    ok((await text(page, '#toast')).includes('你輸入了 3 個'), '長度不對時說明輸入了幾個字')
    await page.$eval('#me-add-code', e => (e.value = '')); await page.$eval('#me-add-code', e => (e.value = '來用攝影地圖互相看照片！打開 https://elike143.github.io/photo-map/ 用 Google 登入後，輸入我的邀請碼：aaaaa-aaaaa')); await page.click('#me-add'); await wait(2000)
    ok((await page.$$eval('#me-friends .name', es => es.map(e => e.textContent))).includes('羿茹'), '加好友成功，出現在好友名單')
    await page.click('#me-close')
    ok((await text(page, '#count')) === '1 張', '加好友後看得到好友的照片，私人的看不到')
    ok(await layoutOk(page), '雲端模式上方按鈕不重疊、不超出畫面')
    await tapMap(page, 120.67, 24.15)
    ok((await text(page, '#p-owner')).includes('羿茹'), '好友照片卡標示是誰拍的')
    ok(await page.$eval('#p-delete', e => e.hidden) && await page.$eval('#p-note', e => e.readOnly), '好友的照片不能刪、不能改備註')
    ok((await page.$eval('#p-img', e => e.src)).startsWith('blob:'), '好友照片下載得到')
    await page.click('#p-close')
    // 匯入、上傳（雲端出錯時要顯示原因，恢復後重試成功）
    R.failUploads = 999
    await importFiles(page, [FIX('gps.jpg'), FIX('gps-nearby.jpg'), FIX('nogps.jpg')])
    await page.evaluate(() => { window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.querySelector('#toast').textContent)).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true }) })
    await page.click('#i-save')
    // 等到出現提示為止（GitHub 的機器比較慢，固定等 1.5 秒有時不夠）
    await page.waitForFunction(() => window.__toasts.some(t => t.includes('上傳失敗')), { timeout: 15000 }).catch(() => {})
    ok((await page.evaluate(() => window.__toasts)).some(t => t.includes('上傳失敗')), '上傳失敗時顯示原因')
    R.failUploads = 0
    R.noPinCol = true   // 模擬還沒跑 photo-pin.sql 的雲端
    await page.click('#btn-me'); await page.click('#me-sync'); await wait(3000); await page.click('#me-close')
    const mine = R.photos.filter(p => p.owner_id === ME)
    ok(mine.length === 3, '重試後 3 張都上傳到雲端')
    ok([...R.files].filter(f => f.startsWith(ME)).length === 6, '每張照片的大圖和縮圖都有上傳')
    ok((await idb(page)).every(p => !p.pending), '手機上沒有卡住的待上傳項目')
    await wait(3500)
    ok(mine.filter(p => p.lat != null).every(p => p.address), '地址反查後也同步到雲端')
    ok(await shown(page, '#btn-noloc'), '沒位置的照片會顯示「N 張沒位置」')
    ok(R.photos.filter(p => p.owner_id === ME).every(p => !('pin_icon' in p)), '雲端還沒加圖釘欄位時，照片照樣上傳')
    R.noPinCol = false
    // 圖釘樣式：每張照片各自選，一律黑色
    const icons = () => page.evaluate(async () => Object.fromEntries((await window.__map.getSource('photos').getData()).features.map(f => [f.properties.id, f.properties.icon])))
    let ic = await icons()
    ok(ic['aaaaaaaa-0000-0000-0000-000000000001'] === 'heart|#3ccf8e', '好友照片的圖釘用他選的樣式（愛心），外框是好友的顏色')
    ok(Object.entries(ic).filter(([id]) => !id.startsWith('aaaa')).every(([, i]) => i === 'dot|#4da3ff'), '新匯入的照片預設圓點，外框是自己的顏色')
    await page.evaluate(() => window.__map.jumpTo({ center: [121.553333, 25.041667], zoom: 19 })); await wait(800)
    await tapMap(page, 121.553333, 25.041667)
    ok((await page.$$('#p-pins .pin-choice')).length === 10, '照片面板裡有 10 種圖釘可選')
    ok(!(await shown(page, '#me-pins').catch(() => false)), '「我的」面板不再有圖釘選擇')
    await page.click('#p-pins [data-pin="star"]'); await wait(1500)
    ok(await page.$eval('#p-pins [data-pin="star"]', e => e.classList.contains('on')), '選中的圖釘有標示')
    const starId = R.photos.find(p => p.pin_icon === 'star')?.id
    ok(!!starId, '換圖釘後存到雲端')
    ic = await icons()
    ok(ic[starId] === 'star|#4da3ff', '這張照片的圖釘換成星星')
    ok(Object.values(ic).includes('dot|#4da3ff') && Object.values(ic).includes('heart|#3ccf8e'), '地圖上同時有不同樣式的圖釘')
    ok(await page.evaluate(() => window.__map.hasImage('star|#4da3ff')), '地圖畫得出新的圖釘')
    ok(await page.evaluate(() => { const im = window.__map.style.getImage('star|#4da3ff').data, w = im.width, i = ((w / 2 | 0) * w + (w / 2 | 0)) * 4; return im.data[i] < 40 && im.data[i + 1] < 40 && im.data[i + 2] < 40 }), '圖釘本體是黑色')
    await page.click('#p-close')
    await page.evaluate(() => window.__map.jumpTo({ center: [120.67, 24.15], zoom: 12 })); await wait(800)
    await tapMap(page, 120.67, 24.15)
    ok(!(await shown(page, '#p-pin-row')), '好友的照片不能換圖釘')
    await page.click('#p-close')
    // 聚合：兩張很近的照片
    await page.evaluate(() => window.__map.jumpTo({ center: [121.55, 25.04], zoom: 10 })); await wait(800)
    const clusters = await page.evaluate(() => window.__map.queryRenderedFeatures({ layers: ['clusters'] }).map(f => f.properties.point_count))
    ok(clusters.includes(2), '靠很近的照片聚合成數字群組')
    // 選取好友
    await page.click('#btn-friends'); await wait(300)
    await page.click('#fr-list .person:nth-child(2) input'); await wait(300)
    ok((await text(page, '#count')).startsWith('2 張'), '取消勾選好友後，好友的照片不顯示')
    ok(await shown(page, '#why'), '說明有照片被「選取好友」隱藏')
    await page.click('#fr-all'); await page.click('#fr-close'); await wait(300)
    // 私人與分享
    await page.evaluate(() => window.__map.jumpTo({ center: [121.553333, 25.041667], zoom: 18 })); await wait(800)
    await tapMap(page, 121.553333, 25.041667)
    ok(await shown(page, '#p-share'), '自己的照片可以分享')
    await page.evaluate(() => { navigator.share = undefined; navigator.clipboard.writeText = async t => (window.__copied = t) })
    await page.click('#p-share'); await wait(800)
    const link = await page.evaluate(() => window.__copied)
    ok(/\?share=tok\d+$/.test(link || ''), '產生分享連結 ' + link)
    await page.click('#p-private'); await wait(1500)
    const priv = R.photos.find(p => p.id === R.shares[0]?.photo_id)
    ok(priv?.visibility === 'private', '設為私人後同步到雲端')
    ok(await page.$eval('#p-share', e => e.hidden), '私人照片不能分享')
    // 未登入的人開分享連結
    const guest = await newPage(browser, vp)
    await attachMocks(guest, R, () => null)
    const guestUrl = link.replace(/^.*\/photo-map\//, 'http://localhost:4182/photo-map/')
    await guest.goto(guestUrl, { waitUntil: 'load' }); await wait(1500)
    ok((await text(guest, '#s-time')).includes('失效'), '照片改成私人後，分享連結失效')
    await page.bringToFront(); await page.click('#p-private'); await wait(1500)
    await guest.bringToFront(); await guest.goto('about:blank'); await guest.goto(guestUrl, { waitUntil: 'load' }); await wait(1500)
    ok((await text(guest, '#s-time')).startsWith('2026/12/10'), '未登入也能看分享的照片')
    ok((await guest.$eval('#s-nav-apple', e => e.href)).includes('daddr=25.04'), '分享頁有導航')
    ok(!(await shown(guest, '#login')), '分享頁不要求登入')
    await guest.browserContext().close(); await page.bringToFront()
    await page.click('#p-close')
    // 離線排隊
    await page.setOfflineMode(true)
    await page.evaluate(() => dispatchEvent(new Event('offline')))
    const before = R.photos.length
    await importFiles(page, [FIX('gps.jpg')])
    await page.click('#i-save'); await wait(1000)
    ok((await text(page, '#toast')).includes('有網路時會自動上傳'), '離線匯入時提示稍後上傳')
    ok(R.photos.length === before, '離線時不會上傳')
    await page.setOfflineMode(false)
    await page.evaluate(() => dispatchEvent(new Event('online'))); await wait(3000)
    ok(R.photos.length === before + 1, '恢復網路後自動上傳')
    // 解除好友
    await page.click('#btn-me'); await wait(300)
    await page.click('#me-friends .person button'); await wait(2500)
    await page.click('#me-close')
    ok(!R.friends.length && (await idb(page)).every(p => p.ownerId === ME), '解除好友後好友的照片從手機移除')
    // 重開 App
    await page.reload({ waitUntil: 'networkidle0' }); await wait(2000)
    ok((await text(page, '#count')).startsWith('3 張'), '重開後照片都還在')
    ok(Object.values(await icons()).includes('star|#4da3ff'), '重開後圖釘樣式還在')
    // 換邀請碼
    await page.click('#btn-me'); await wait(300)
    R.oldSchema = true
    await page.click('#me-regen'); await wait(800)
    ok((await text(page, '#toast')).includes('重新執行 schema.sql'), '雲端資料庫還沒更新時，換邀請碼會說明要重跑 schema.sql')
    R.oldSchema = false
    await page.click('#me-regen'); await wait(800)
    ok((await text(page, '#me-code')) === 'NEWCODE001', '換新邀請碼後顯示新碼')
    // 刪除帳號：先刪雲端檔案，再刪帳號，手機上的資料也清掉
    await page.click('#me-delete'); await wait(3000)
    ok(R.deleted === ME, '刪除帳號有呼叫雲端')
    ok(![...R.files].some(f => f.startsWith(ME + '/')), '刪除帳號時雲端上自己的照片檔都刪掉了')
    ok(await shown(page, '#login') && !(await idb(page)).length, '刪除帳號後回到登入畫面，手機上的資料清空')
    ok(!page.errors.length, '沒有程式錯誤 ' + page.errors.join('; '))
    const unmocked = R.log.filter(l => l.includes('unmocked'))
    ok(!unmocked.length, '沒有未預期的雲端呼叫')
    await page.browserContext().close()
  }
}

await browser.close()
servers.forEach(s => s.close())
console.log(`\n結果：${pass} 項通過，${fail} 項失敗`)
process.exit(fail ? 1 : 0)
