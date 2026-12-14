import 'maplibre-gl/dist/maplibre-gl.css'
import './style.css'
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import * as db from './db.js'
import { readExif, exifLine } from './exif.js'
import { makeImages } from './image.js'
import { reverseGeocode, searchPlace } from './geocode.js'
import { CLOUD } from './config.js'
import * as cloud from './cloud.js'
import { PINS, pinById, drawPin } from './pins.js'

const $ = id => document.getElementById(id)
const state = {
  me: null,            // 登入的人（單機模式是 null）
  photos: [],          // 不含排隊刪除中的
  profiles: new Map(), // id → { display_name, color, ... }
  hidden: new Set(JSON.parse(localStorage.getItem('hiddenOwners') || '[]')), // 「選取好友」沒勾的人
  from: null, to: null, current: null, pending: [], pick: null
}
const urls = new Map()   // 照片 id＋種類 → 圖片網址，避免一直重建

// ============================================================
// 啟動
// ============================================================
const shareToken = new URLSearchParams(location.search).get('share')
if (shareToken && CLOUD) {
  showShare(shareToken)
} else {
  start()
}

async function start() {
  if (CLOUD) {
    state.me = await cloud.currentUser()
    if (!state.me) {
      $('login').hidden = false
      $('btn-google').onclick = () => cloud.signInWithGoogle()
      return
    }
    // 登入後把網址上的登入參數清掉
    if (location.search.includes('code=')) history.replaceState(null, '', location.pathname)
    await claimLocalPhotos()
    $('btn-friends').hidden = false
    $('btn-me').hidden = false
  }
  await loadLocal()
  initMap()
  if (CLOUD) {
    syncNow()
    addEventListener('online', syncNow)
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow())
  }
}

// 第一版（還沒有帳號時）存在手機裡的照片，登入後歸到自己名下並上傳
async function claimLocalPhotos() {
  for (const p of await db.allPhotos()) {
    if (!p.ownerId) await db.putPhoto({ ...p, ownerId: state.me.id, pending: 'upload', visibility: p.visibility || 'friends' })
  }
}

async function loadLocal() {
  state.photos = (await db.allPhotos()).filter(p => p.pending !== 'delete')
  state.profiles = new Map((await db.allProfiles()).map(p => [p.id, p]))
  const hasFriends = [...state.profiles.keys()].some(id => id !== state.me?.id)
  if (!hasFriends && state.hidden.size) { state.hidden.clear(); localStorage.setItem('hiddenOwners', '[]') }
  drawMe()
}

// 同時被叫好幾次沒關係：cloud.sync 會自己排隊，跑完再補跑一次
async function syncNow() {
  $('me-status').textContent = '同步中…'
  try {
    await cloud.sync(async () => { await loadLocal(); render(false) })
    const waiting = (await db.allPhotos()).filter(p => p.pending).length
    if (cloud.lastError) {
      $('me-status').textContent = `有 ${waiting} 筆還沒上傳。原因：${cloud.lastError}`
      toast('上傳失敗：' + cloud.lastError)
    } else {
      $('me-status').textContent = navigator.onLine
        ? (waiting ? `還有 ${waiting} 筆等待上傳` : '全部已同步 ' + fmtTime(new Date().toISOString()))
        : '沒有網路，連上後會自動同步'
    }
  } catch (e) {
    $('me-status').textContent = '同步失敗：' + e.message
  }
}

// 修改一張照片：以手機資料庫裡最新的那份為準，改完先存手機，再找機會上傳
async function edit(id, fields, kind = 'update') {
  const cur = await db.getPhoto(id)
  if (!cur) return null
  Object.assign(cur, fields, { rev: (cur.rev || 0) + 1 })
  if (CLOUD) cur.pending = cur.pending === 'upload' && kind !== 'delete' ? 'upload' : kind
  await db.putPhoto(cur)
  const i = state.photos.findIndex(x => x.id === id)
  if (kind === 'delete') state.photos = state.photos.filter(x => x.id !== id)
  else if (i >= 0) state.photos[i] = cur
  if (state.current?.id === id) state.current = cur
  if (CLOUD) syncNow()
  return cur
}

const isMine = p => !CLOUD || p.ownerId === state.me?.id
// 圖釘：本體一律黑色，外框是拍照的人的代表色（分得出是誰拍的）；樣式每張照片各自選
const PIN_COLOR = '#1b1b1f'
const ownerColor = p => (CLOUD ? state.profiles.get(p.ownerId)?.color : null) || '#ff7a3d'
const photoPin = p => pinById(p.pinIcon).id
const ownerName = p => state.profiles.get(p.ownerId)?.display_name || '好友'

// ============================================================
// 地圖
// ============================================================
maplibregl.setWorkerUrl(workerUrl)   // 讓打包後的地圖背景程式找得到
let map

// 底圖樣式抓不到（例如沒網路、也還沒存過）時，改用素色底，圖釘照樣顯示
const FALLBACK_STYLE = { version: 8, sources: {}, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#2a2e35' } }] }
async function loadStyle() {
  try {
    const r = await fetch('https://tiles.openfreemap.org/styles/liberty', { signal: AbortSignal.timeout(8000) })
    if (r.ok) return await r.json()
  } catch { /* 用備用底圖 */ }
  setTimeout(() => toast('沒有網路，地圖底圖暫時無法顯示'), 500)
  return FALLBACK_STYLE
}

async function initMap() {
  map = new maplibregl.Map({
    container: 'map',
    style: await loadStyle(),
    center: [121.0, 23.7],
    zoom: 6.6,
    attributionControl: { compact: true }
  })
  if (import.meta.env.VITE_EXPOSE_MAP) window.__map = map   // 只有自動化測試的版本才開放從外面操作地圖
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
  map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'top-right')

  map.on('load', () => {
    map.addSource('photos', { type: 'geojson', data: toGeoJSON([]), cluster: true, clusterRadius: 44, clusterMaxZoom: 17 })
    // 聚合群組：圓圈＋數字
    map.addLayer({ id: 'clusters', type: 'circle', source: 'photos', filter: ['has', 'point_count'],
      paint: {
        'circle-color': '#ff7a3d',
        'circle-radius': ['step', ['get', 'point_count'], 18, 10, 23, 50, 29],
        'circle-stroke-width': 3, 'circle-stroke-color': '#14161a'
      } })
    map.addLayer({ id: 'cluster-count', type: 'symbol', source: 'photos', filter: ['has', 'point_count'],
      // 數字也畫成圖片，不用下載字型：沒網路、底圖抓不到時，圖釘和數字照樣顯示
      layout: { 'icon-image': ['concat', 'n|', ['get', 'point_count_abbreviated']], 'icon-allow-overlap': true, 'icon-ignore-placement': true } })
    // 單張照片圖釘：顏色代表是誰拍的
    // 單張照片圖釘：圖示是拍照的人選的，顏色代表是誰拍的。圖示用到才畫（樣式|顏色）
    map.on('styleimagemissing', e => addPinImage(e.id))
    map.addLayer({ id: 'pin', type: 'symbol', source: 'photos', filter: ['!', ['has', 'point_count']],
      layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': ['get', 'anchor'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } })

    map.on('click', 'clusters', onClusterClick)
    map.on('click', 'pin', e => openPhoto(e.features[0].properties.id))
    for (const l of ['clusters', 'pin']) {
      map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'))
      map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''))
    }
    map.on('click', onMapClickForPick)
    render(true)
  })
}

function visible() {
  return state.photos.filter(p => {
    if (p.lat == null) return false
    if (CLOUD && state.hidden.has(p.ownerId)) return false
    const d = localDate(p.takenAt)
    return (!state.from || d >= state.from) && (!state.to || d <= state.to)
  })
}

// 把圖釘或數字畫成地圖用的圖片（名稱：樣式|顏色，或 n|數字）
function addPinImage(name) {
  const [id, arg] = name.split('|')
  if (!arg || !map || map.hasImage(name)) return
  const c = id === 'n' ? drawNumber(arg) : drawPin(id, PIN_COLOR, 56, arg)
  map.addImage(name, c.getContext('2d').getImageData(0, 0, c.width, c.height), { pixelRatio: 2 })
}

function toGeoJSON(list) {
  return {
    type: 'FeatureCollection',
    features: list.map(p => ({ type: 'Feature', properties: { id: p.id, icon: photoPin(p) + '|' + ownerColor(p), anchor: pinById(p.pinIcon).anchor || 'center' }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }))
  }
}

function render(fit) {
  if (!map) return
  const list = visible()
  const data = toGeoJSON(list)
  data.features.forEach(f => addPinImage(f.properties.icon))   // 先畫好圖示再更新地圖，免得圖釘一開始是空的
  map.getSource('photos')?.setData(data)
  const total = state.photos.length
  $('count').textContent = total ? `${list.length} 張` + (list.length !== total ? ` / 共 ${total}` : '') : '還沒有照片，按＋匯入'
  const noLoc = state.photos.filter(p => p.lat == null && isMine(p))
  $('btn-noloc').hidden = !noLoc.length
  $('btn-noloc').textContent = `${noLoc.length} 張沒位置`
  // 照片存在卻沒出現在地圖上時，告訴使用者原因
  const withLoc = state.photos.filter(p => p.lat != null)
  const byFriend = withLoc.filter(p => CLOUD && state.hidden.has(p.ownerId)).length
  const byDate = withLoc.length - list.length - byFriend
  const reasons = []
  if (byFriend) reasons.push(`${byFriend} 張被「選取好友」隱藏`)
  if (byDate > 0) reasons.push(`${byDate} 張不在選的日期內`)
  $('why').hidden = !reasons.length
  $('why-text').textContent = reasons.join('，')
  const friendCount = [...state.profiles.keys()].filter(id => id !== state.me?.id).length
  const shown = [state.me?.id, ...state.profiles.keys()].filter((id, i, a) => id && a.indexOf(id) === i && !state.hidden.has(id)).length
  $('btn-friends').textContent = friendCount ? `選取好友（${shown}/${friendCount + 1}）` : '選取好友'
  if (fit && list.length) {
    const b = new maplibregl.LngLatBounds()
    list.forEach(p => b.extend([p.lng, p.lat]))
    map.fitBounds(b, { padding: 80, maxZoom: 15, duration: 0 })
  }
}

async function onClusterClick(e) {
  const f = e.features[0]
  const src = map.getSource('photos')
  const id = f.properties.cluster_id
  const zoom = await src.getClusterExpansionZoom(id)
  if (zoom <= 17 && map.getZoom() < 17) {
    map.easeTo({ center: f.geometry.coordinates, zoom })
  } else {
    const leaves = await src.getClusterLeaves(id, 200, 0)
    openList(leaves.map(l => l.properties.id))
  }
}

// ============================================================
// 照片卡
// ============================================================
async function imageUrl(p, which = 'thumb') {
  const key = p.id + which
  if (urls.has(key)) return urls.get(key)
  const b = await db.getBlobs(p.id)
  let blob = b?.[which]
  if (!blob && CLOUD) blob = await cloud.download(p, which)
  if (!blob && which === 'image') return imageUrl(p, 'thumb')   // 沒網路時先用縮圖頂著
  if (!blob) return ''
  const u = URL.createObjectURL(blob)
  urls.set(key, u)
  return u
}

async function openPhoto(id) {
  const p = state.photos.find(x => x.id === id)
  if (!p) return
  state.current = p
  closeSheets()
  const mine = isMine(p)
  $('p-img').src = ''
  $('p-time').textContent = fmtTime(p.takenAt)
  $('p-addr').textContent = p.address || (p.lat != null ? `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : '沒有位置')
  $('p-owner').textContent = mine ? '' : `${ownerName(p)} 拍的`
  $('p-owner').hidden = mine
  // 相機資訊：照片檔裡沒有時明講，不要整塊空白；順便說位置是從哪來的
  const src = p.lat == null ? '' : p.locationSource === 'manual' ? '位置：手動放在地圖上' : '位置：照片裡的 GPS'
  $('p-exif').textContent = [exifLine(p) || '沒有相機資訊（照片檔裡沒有記錄相機和拍攝參數）', src].filter(Boolean).join('\n')
  $('p-note').value = p.note || ''
  $('p-note').readOnly = !mine
  $('p-note').placeholder = mine ? '寫點什麼…' : '（沒有備註）'
  $('p-private-row').hidden = !CLOUD || !mine
  $('p-pin-row').hidden = !mine || p.lat == null
  if (mine) drawPinPicker(p)
  $('p-private').checked = p.visibility === 'private'
  $('p-share').hidden = !CLOUD || p.visibility === 'private'
  $('own-row').querySelectorAll('#p-move,#p-delete').forEach(b => (b.hidden = !mine))
  $('nav-row').hidden = p.lat == null
  $('p-move').textContent = p.lat == null ? '在地圖上放位置' : '移動位置'
  $('p-nav-apple').href = `https://maps.apple.com/?daddr=${p.lat},${p.lng}`
  $('p-nav-google').href = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`
  $('sheet-photo').hidden = false
  $('sheet-photo').scrollTop = 0
  $('p-img').src = await imageUrl(p, 'image')
}

$('p-note').addEventListener('change', async () => {
  const p = state.current
  if (!p || !isMine(p)) return
  await edit(p.id, { note: $('p-note').value.trim() })
  toast('備註已儲存')
})
$('p-private').addEventListener('change', async () => {
  const p = state.current
  if (!p) return
  const visibility = $('p-private').checked ? 'private' : 'friends'
  $('p-share').hidden = visibility === 'private'
  await edit(p.id, { visibility })
  toast(visibility === 'private' ? '已設為只有你看得到' : '好友看得到了')
})
$('p-share').onclick = async () => {
  const p = state.current
  if (!p) return
  if (!navigator.onLine) return toast('要有網路才能建立分享連結')
  if (p.pending === 'upload') return toast('這張還在上傳，稍等一下再分享')
  try {
    const url = await cloud.shareLink(p.id, state.me.id)
    const text = `${fmtTime(p.takenAt)} ${p.address || ''}`.trim()
    if (navigator.share) {
      await navigator.share({ title: '攝影地圖', text, url }).catch(() => {})
    } else {
      await navigator.clipboard.writeText(url)
      toast('連結已複製')
    }
  } catch (e) { toast('分享失敗：' + e.message) }
}
$('p-close').onclick = closeSheets
$('p-delete').onclick = async () => {
  const p = state.current
  if (!p || !confirm('確定刪除這張照片？刪除後無法復原。')) return
  const cur = await db.getPhoto(p.id)
  if (CLOUD && cur?.pending !== 'upload') await edit(p.id, {}, 'delete')
  else { await db.deletePhotoLocal(p.id); state.photos = state.photos.filter(x => x.id !== p.id) }
  closeSheets(); render(false); toast('已刪除')
}
$('p-move').onclick = () => {
  const p = state.current
  closeSheets()
  startPick(async (lat, lng) => {
    await edit(p.id, { lat, lng, locationSource: 'manual', address: null }); render(false)
    toast('位置已更新')
    const address = await reverseGeocode(lat, lng)
    if (address) await edit(p.id, { address })
  })
}

async function openList(ids, title) {
  closeSheets()
  $('l-title').textContent = title ? `${title}（${ids.length}）` : `這裡有 ${ids.length} 張`
  const grid = $('l-grid')
  grid.replaceChildren()
  const list = ids.map(id => state.photos.find(p => p.id === id)).filter(Boolean).sort((a, b) => b.takenAt.localeCompare(a.takenAt))
  $('sheet-list').hidden = false
  for (const p of list) {
    const img = document.createElement('img')
    img.alt = fmtTime(p.takenAt)
    img.onclick = () => openPhoto(p.id)
    grid.append(img)
    img.src = await imageUrl(p)
  }
}
$('l-close').onclick = closeSheets
$('btn-noloc').onclick = () => openList(state.photos.filter(p => p.lat == null && isMine(p)).map(p => p.id), '沒有位置的照片')

// ============================================================
// 匯入
// ============================================================
$('btn-add').onclick = () => {
  if (localStorage.getItem('tipSeen')) return $('file').click()
  closeSheets(); $('sheet-tip').hidden = false
}
$('tip-ok').onclick = () => {
  localStorage.setItem('tipSeen', '1')
  closeSheets(); $('file').click()
}

$('file').addEventListener('change', async e => {
  const files = [...e.target.files]
  e.target.value = ''
  if (!files.length) return
  closeSheets()
  state.pending = []
  $('i-list').replaceChildren()
  $('i-title').textContent = `讀取中… 0 / ${files.length}`
  $('sheet-import').hidden = false
  for (const [i, f] of files.entries()) {
    try {
      const [meta, imgs] = await Promise.all([readExif(f), makeImages(f)])
      state.pending.push({ id: crypto.randomUUID(), ...meta, imgs, note: '', locationSource: meta.lat != null ? 'exif' : null })
    } catch (err) {
      toast(`${f.name} 讀不到，已略過`)
    }
    $('i-title').textContent = `讀取中… ${i + 1} / ${files.length}`
  }
  drawImport()
})

function drawImport() {
  const list = state.pending
  const missing = list.filter(p => p.lat == null).length
  $('i-title').textContent = `匯入 ${list.length} 張照片`
  $('i-hint').hidden = !missing
  $('i-hint').textContent = missing === list.length && list.length > 1
    ? `全部 ${missing} 張都沒有位置。可能是選照片時沒打開「選項 → 位置」，可以按取消重選；或是逐張按「在地圖上點」。`
    : `有 ${missing} 張沒有位置，請按「在地圖上點」手動放；也可以先存，之後再補。`
  const box = $('i-list')
  box.replaceChildren(...list.map(p => {
    const row = document.createElement('div')
    row.className = 'item'
    const img = document.createElement('img')
    img.src = p.thumbUrl ||= URL.createObjectURL(p.imgs.thumb)
    const meta = document.createElement('div')
    meta.className = 'meta'
    const t = document.createElement('div'); t.textContent = fmtTime(p.takenAt)
    const g = document.createElement('div')
    g.className = p.lat != null ? 'ok' : 'bad'
    g.textContent = p.lat != null ? (p.locationSource === 'manual' ? '✓ 已手動放位置' : '✓ 有 GPS 位置') : '✗ 沒有位置'
    const note = document.createElement('input')
    note.placeholder = '備註（可不填）'
    note.value = p.note
    note.oninput = () => (p.note = note.value)
    note.style.cssText = 'background:#14161a;border:1px solid #2e323a;border-radius:8px;padding:8px;font-size:16px;color:inherit'
    const cam = document.createElement('div')
    cam.className = p.camera || exifLine(p) ? 'ok' : 'quiet'
    cam.textContent = p.camera ? '✓ ' + p.camera : exifLine(p) ? '✓ 有拍攝參數' : '沒有相機資訊'
    meta.append(t, g, cam)
    if (p.lat == null || p.locationSource === 'manual') {
      const b = document.createElement('button')
      b.className = 'btn small'
      b.textContent = p.lat == null ? '在地圖上點' : '重新點位置'
      b.onclick = () => {
        $('sheet-import').hidden = true
        startPick((lat, lng) => {
          Object.assign(p, { lat, lng, locationSource: 'manual' })
          $('sheet-import').hidden = false
          drawImport()
        }, () => ($('sheet-import').hidden = false))
      }
      meta.append(b)
    }
    meta.append(note)
    row.append(img, meta)
    return row
  }))
}

$('i-cancel').onclick = () => {
  state.pending.forEach(p => p.thumbUrl && URL.revokeObjectURL(p.thumbUrl))
  state.pending = []
  closeSheets()
}
$('i-save').onclick = async () => {
  const list = state.pending
  state.pending = []
  closeSheets()
  for (const p of list) {
    const { imgs, thumbUrl: tu, ...rest } = p
    const photo = { ...rest, note: (p.note || '').trim(), width: imgs.width, height: imgs.height,
      address: null, visibility: 'friends', pinIcon: pinById(localStorage.getItem('lastPin')).id, createdAt: new Date().toISOString(),
      ownerId: state.me?.id, pending: CLOUD ? 'upload' : null }
    await db.savePhoto(photo, { image: imgs.image, thumb: imgs.thumb })
    if (tu) urls.set(photo.id + 'thumb', tu)
    state.photos.push(photo)
  }
  render(true)
  toast(`已存 ${list.length} 張` + (CLOUD ? (navigator.onLine ? '，上傳中' : '，有網路時會自動上傳') : ''))
  if (CLOUD) syncNow()
  // 背景慢慢補地址（每秒一筆）
  for (const p of list) {
    if (p.lat == null) continue
    const address = await reverseGeocode(p.lat, p.lng)
    if (address) await edit(p.id, { address })
  }
}

// ============================================================
// 手動點位置
// ============================================================
function startPick(done, cancel) {
  state.pick = { done, cancel }
  $('pick-banner').hidden = false
  $('pick-q').value = ''; $('pick-results').replaceChildren()
  $('btn-add').hidden = true
  map.getCanvas().style.cursor = 'crosshair'
}
function endPick() {
  state.pick = null
  $('pick-banner').hidden = true
  $('btn-add').hidden = false
  map.getCanvas().style.cursor = ''
}
function onMapClickForPick(e) {
  if (!state.pick) return
  const { done } = state.pick
  endPick()
  done(e.lngLat.lat, e.lngLat.lng)
}
// 輸入地址找位置：選一筆結果就把照片放在那裡
$('pick-search').onsubmit = async e => {
  e.preventDefault()
  const q = $('pick-q').value.trim()
  if (!q) return
  if (!navigator.onLine) return toast('沒有網路，請直接在地圖上點')
  $('pick-q').blur()
  const box = $('pick-results'), msg = t => { const d = document.createElement('div'); d.className = 'quiet'; d.textContent = t; box.replaceChildren(d) }
  msg('搜尋中…')
  try {
    const list = await searchPlace(q)
    if (!state.pick) return
    if (!list.length) return msg('找不到這個地址，換個寫法試試（例如加上縣市），或直接在地圖上點')
    box.replaceChildren(...list.map(x => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = x.label
      b.onclick = () => {
        if (!state.pick) return
        const { done } = state.pick
        endPick()
        map.flyTo({ center: [x.lng, x.lat], zoom: Math.max(map.getZoom(), 16) })
        done(x.lat, x.lng)
      }
      return b
    }))
  } catch (err) { msg(err.message || '搜尋失敗') }
}
$('pick-cancel').onclick = () => {
  const c = state.pick?.cancel
  endPick(); c && c()
}

// ============================================================
// 日期篩選
// ============================================================
$('btn-filter').onclick = () => {
  closeSheets()
  $('f-from').value = state.from || ''
  $('f-to').value = state.to || ''
  $('sheet-filter').hidden = false
}
$('f-apply').onclick = () => {
  state.from = $('f-from').value || null
  state.to = $('f-to').value || null
  $('btn-filter').textContent = state.from || state.to ? `${state.from || '最早'} ～ ${state.to || '今天'}` : '全部日期'
  closeSheets(); render(true)
}
$('f-clear').onclick = () => {
  state.from = state.to = null
  $('btn-filter').textContent = '全部日期'
  closeSheets(); render(true)
}

// ============================================================
// 選取好友（只影響自己的地圖顯示誰的照片）
// ============================================================
function people() {
  const me = state.profiles.get(state.me?.id) || { id: state.me?.id, display_name: '我', color: '#ff7a3d' }
  const friends = [...state.profiles.values()].filter(p => p.id !== state.me?.id)
    .sort((a, b) => a.display_name.localeCompare(b.display_name, 'zh-Hant'))
  return { me, friends }
}
function personRow(p, label, right) {
  const row = document.createElement('div')
  row.className = 'person'
  const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = p.color || '#ff7a3d'
  const name = document.createElement('span'); name.className = 'name'; name.textContent = label
  row.append(dot, name)
  if (right) row.append(right)
  return row
}
function saveHidden() {
  localStorage.setItem('hiddenOwners', JSON.stringify([...state.hidden]))
  render(false)
}
function drawFriendFilter() {
  const { me, friends } = people()
  $('fr-list').replaceChildren(...[[me, '我自己'], ...friends.map(f => [f, f.display_name || '好友'])].map(([p, label]) => {
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.checked = !state.hidden.has(p.id)
    cb.style.cssText = 'width:24px;height:24px;accent-color:#ff7a3d'
    cb.onchange = () => {
      if (!cb.checked && p.id === state.me?.id && !friends.length) { cb.checked = true; return toast('還沒有好友時，至少要顯示自己的照片') }
      cb.checked ? state.hidden.delete(p.id) : state.hidden.add(p.id); saveHidden()
    }
    const row = personRow(p, label, cb)
    row.onclick = e => { if (e.target !== cb) { cb.checked = !cb.checked; cb.onchange() } }
    return row
  }))
  if (!friends.length) {
    const tip = document.createElement('p'); tip.className = 'quiet'
    tip.textContent = '還沒有好友。按右上角的頭像，用邀請碼加好友。'
    $('fr-list').append(tip)
  }
}
$('btn-friends').onclick = () => { closeSheets(); drawFriendFilter(); $('sheet-friends').hidden = false }
$('fr-close').onclick = closeSheets
$('why-reset').onclick = () => {
  state.hidden.clear(); state.from = state.to = null
  $('btn-filter').textContent = '全部日期'
  saveHidden(); render(true)
}
$('fr-all').onclick = () => { state.hidden.clear(); saveHidden(); drawFriendFilter() }
$('fr-none').onclick = () => { people().friends.forEach(f => state.hidden.add(f.id)); state.hidden.delete(state.me.id); saveHidden(); drawFriendFilter() }

// ============================================================
// 我的帳號與好友
// ============================================================
function drawMe() {
  if (!CLOUD || !state.me) return
  const { me, friends } = people()
  const btn = $('btn-me')
  btn.replaceChildren()
  if (me.avatar_url) {
    const img = document.createElement('img'); img.src = me.avatar_url; img.alt = ''; img.referrerPolicy = 'no-referrer'
    btn.append(img)
  } else btn.textContent = (me.display_name || '我').slice(0, 1)
  $('me-name').textContent = me.display_name || '我'
  $('me-code').textContent = me.invite_code?.length === 10 ? me.invite_code : '（同步後顯示）'   // 手機上可能還存著舊的 6 碼，不要顯示失效的碼
  $('me-friends').replaceChildren(...friends.map(f => {
    const rm = document.createElement('button')
    rm.className = 'link'; rm.style.color = '#ff5a5a'; rm.textContent = '解除'
    rm.onclick = async () => {
      if (!confirm(`確定和 ${f.display_name} 解除好友？解除後雙方都看不到對方的照片。`)) return
      try { await cloud.removeFriend(state.me.id, f.id); state.profiles.delete(f.id); drawMe(); toast('已解除好友'); syncNow() }
      catch (e) { toast('失敗：' + e.message) }
    }
    return personRow(f, f.display_name || '好友', rm)
  }))
  if (!friends.length) {
    const tip = document.createElement('p'); tip.className = 'quiet'; tip.textContent = '還沒有好友'
    $('me-friends').append(tip)
  }
}
$('btn-me').onclick = () => { closeSheets(); drawMe(); $('sheet-me').hidden = false }

// 聚合群組上的數字
function drawNumber(text) {
  const c = document.createElement('canvas'); c.width = 80; c.height = 40
  const g = c.getContext('2d')
  g.font = 'bold 28px system-ui, -apple-system, "Noto Sans TC", sans-serif'
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1a0d05'
  g.fillText(text, 40, 21)
  return c
}

// 照片面板裡的「圖釘樣式」：10 種選一種，只改這張照片
function drawPinPicker(p) {
  const cur = photoPin(p)
  $('p-pins').replaceChildren(...PINS.map(pin => {
    const b = document.createElement('button')
    b.className = 'pin-choice' + (pin.id === cur ? ' on' : '')
    b.dataset.pin = pin.id; b.setAttribute('aria-pressed', pin.id === cur); b.title = pin.name
    const img = drawPin(pin.id, PIN_COLOR, 64, ownerColor(p)); img.setAttribute('aria-hidden', 'true')
    const label = document.createElement('span'); label.textContent = pin.name
    b.append(img, label)
    b.onclick = () => choosePin(pin.id)
    return b
  }))
}
async function choosePin(id) {
  const p = state.current
  if (!p || !isMine(p)) return
  localStorage.setItem('lastPin', id)   // 下次匯入的照片預設用這個
  const cur = await edit(p.id, { pinIcon: id })
  drawPinPicker(cur || p); render(false)
  toast('圖釘已換成「' + pinById(id).name + '」')
}
$('me-close').onclick = closeSheets
// 把輸入整理成邀請碼：可以直接貼整段邀請文字；大小寫、空格、橫線都不影響；O 當 0、I/L 當 1
function cleanInviteCode(raw) {
  const s = String(raw || '').toUpperCase()
  const inMsg = s.match(/邀請碼[：:\s]*([0-9A-F][0-9A-F\s-]{8,}[0-9A-F])/)
  return (inMsg ? inMsg[1] : s).replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-F]/g, '')
}
$('me-add').onclick = async () => {
  const code = cleanInviteCode($('me-add-code').value)
  if (code.length !== 10 && code.length !== 6) return toast(`邀請碼是 10 個字（0-9、A-F），你輸入了 ${code.length} 個`)
  if (!navigator.onLine) return toast('要有網路才能加好友')
  try {
    const f = await cloud.addFriend(code)
    $('me-add-code').value = ''
    toast(`已和 ${f.display_name} 成為好友`)
    await syncNow(); drawMe()
  } catch (e) {
    toast(code.length === 6 && /找不到/.test(e.message) ? '這是舊的 6 碼邀請碼，已經失效了。請朋友打開「我的」看新的 10 碼邀請碼' : e.message)
  }
}
$('me-invite').onclick = async () => {
  const code = state.profiles.get(state.me.id)?.invite_code
  if (!code) return
  const text = `來用攝影地圖互相看照片！打開 ${cloud.APP_URL} 用 Google 登入後，輸入我的邀請碼：${code}`
  if (navigator.share) await navigator.share({ title: '攝影地圖邀請', text }).catch(() => {})
  else { await navigator.clipboard.writeText(text); toast('邀請文字已複製') }
}
$('me-regen').onclick = async () => {
  if (!navigator.onLine) return toast('要有網路才能換邀請碼')
  if (!confirm('換新後，舊的邀請碼立刻失效（已經是好友的不受影響）。確定換新？')) return
  try {
    const code = await cloud.regenerateInviteCode()
    const me = state.profiles.get(state.me.id)
    if (me) me.invite_code = code
    drawMe(); toast('邀請碼已換新')
  } catch (e) {
    // 雲端資料庫還沒套用新版 schema.sql 時，找不到這個功能
    toast(/regenerate_invite_code|function|schema cache/i.test(e.message) ? '雲端資料庫還沒更新：請到 Supabase 重新執行 schema.sql' : '失敗：' + e.message)
  }
}
$('me-sync').onclick = syncNow
$('me-logout').onclick = async () => {
  const waiting = (await db.allPhotos()).filter(p => p.pending).length
  if (!confirm(waiting ? `還有 ${waiting} 筆變更沒上傳，登出會遺失。確定登出？` : '確定登出？手機上的快取會清除，照片仍保存在雲端。')) return
  await cloud.signOut()
  location.reload()
}
$('me-delete').onclick = async () => {
  if (!navigator.onLine) return toast('要有網路才能刪除帳號')
  if (!confirm('刪除帳號會永久刪除你在雲端的所有照片、備註、好友和分享連結，無法復原。確定刪除？')) return
  try {
    toast('刪除中…')
    await cloud.deleteAccount(state.me.id)
    alert('帳號已刪除')
    location.reload()
  } catch (e) { toast('刪除失敗：' + e.message) }
}

// ============================================================
// 分享頁（拿到連結、不用登入的人看到的畫面）
// ============================================================
async function showShare(token) {
  document.querySelectorAll('#topbar,#btn-add,#map').forEach(e => (e.hidden = true))
  const v = $('share-view')
  v.hidden = false
  $('s-time').textContent = '讀取中…'
  const s = await cloud.getShare(token)
  if (!s) {
    $('s-time').textContent = '這個分享連結已失效'
    $('s-addr').textContent = '照片可能被刪除，或被設為私人。'
    v.querySelector('.row').hidden = true
    return
  }
  if (s.blob) $('s-img').src = URL.createObjectURL(s.blob)
  $('s-time').textContent = fmtTime(s.taken_at)
  $('s-owner').textContent = `${s.owner_name || '朋友'} 拍的`
  $('s-addr').textContent = s.address || ''
  $('s-exif').textContent = exifLine({ camera: s.camera, lens: s.lens, fNumber: s.f_number, exposure: s.exposure, iso: s.iso, focalLength: s.focal_length })
  $('s-note').textContent = s.note || ''
  const hasLoc = s.lat != null
  v.querySelector('.row').hidden = !hasLoc
  $('s-nav-apple').href = `https://maps.apple.com/?daddr=${s.lat},${s.lng}`
  $('s-nav-google').href = `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`
}

// ============================================================
// 小工具
// ============================================================
// 面板上方的把手：往下拖超過 80px（或快速往下滑）就收起，不然彈回原位
const CLOSE_BTN = { 'sheet-photo': 'p-close', 'sheet-list': 'l-close', 'sheet-import': 'i-cancel', 'sheet-friends': 'fr-close', 'sheet-me': 'me-close' }
function dismissSheet(sheet) {
  if (sheet.id === 'sheet-import' && state.pending.length && !confirm('放棄這次匯入？')) return false
  const btn = CLOSE_BTN[sheet.id]
  btn ? $(btn).click() : (sheet.hidden = true)
  return true
}
document.querySelectorAll('.sheet:not(#share-view) .grab').forEach(grab => {
  const sheet = grab.closest('.sheet')
  let y0 = 0, t0 = 0, dy = 0, dragging = false
  grab.addEventListener('pointerdown', e => {
    dragging = true; y0 = e.clientY; t0 = e.timeStamp; dy = 0
    grab.setPointerCapture(e.pointerId); sheet.classList.remove('settle'); sheet.classList.add('dragging')
  })
  grab.addEventListener('pointermove', e => {
    if (!dragging) return
    dy = Math.max(0, e.clientY - y0)
    sheet.style.transform = `translateY(${dy}px)`
  })
  const end = e => {
    if (!dragging) return
    dragging = false; sheet.classList.remove('dragging')
    const fast = dy > 30 && dy / Math.max(1, e.timeStamp - t0) > 0.5
    const closed = (dy > 80 || fast) && dismissSheet(sheet)
    sheet.classList.add('settle')
    sheet.style.transform = ''
    if (closed) sheet.classList.remove('settle')
  }
  grab.addEventListener('pointerup', end)
  grab.addEventListener('pointercancel', end)
})

// 內容已經捲到最上面時，手指在面板任何地方繼續往下拉，也能收起面板（像手機內建的面板）
document.querySelectorAll('.sheet:not(#share-view)').forEach(sheet => {
  let y0 = 0, x0 = 0, t0 = 0, dy = 0, mode = null   // mode：null 還沒決定、'drag' 拖面板、'scroll' 交給捲動
  sheet.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || e.target.closest('.grab')) { mode = 'scroll'; return }
    const t = e.touches[0]
    y0 = t.clientY; x0 = t.clientX; t0 = e.timeStamp; dy = 0
    const area = e.target.closest('textarea')   // 正在捲動備註框內的文字時不要收
    mode = sheet.scrollTop > 0 || (area && area.scrollTop > 0) ? 'scroll' : null
  }, { passive: true })
  sheet.addEventListener('touchmove', e => {
    if (mode === 'scroll') return
    const t = e.touches[0], d = t.clientY - y0
    if (mode === null) {
      if (Math.abs(d) < 6 && Math.abs(t.clientX - x0) < 6) return
      mode = d > 0 && Math.abs(d) > Math.abs(t.clientX - x0) && sheet.scrollTop <= 0 ? 'drag' : 'scroll'
      if (mode === 'drag') { sheet.classList.remove('settle'); sheet.classList.add('dragging') }
    }
    if (mode !== 'drag') return
    e.preventDefault()   // 不讓畫面跟著捲（iOS 的彈跳）
    dy = Math.max(0, d)
    sheet.style.transform = `translateY(${dy}px)`
  }, { passive: false })
  const end = e => {
    if (mode !== 'drag') { mode = null; return }
    mode = null; sheet.classList.remove('dragging')
    const fast = dy > 30 && dy / Math.max(1, e.timeStamp - t0) > 0.5
    const closed = (dy > 100 || fast) && dismissSheet(sheet)
    sheet.classList.add('settle')
    sheet.style.transform = ''
    if (closed) sheet.classList.remove('settle')
  }
  sheet.addEventListener('touchend', end)
  sheet.addEventListener('touchcancel', end)
})

function closeSheets() {
  document.querySelectorAll('.sheet:not(#share-view)').forEach(s => (s.hidden = true))
}
function localDate(iso) {
  const d = new Date(iso)
  const z = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`
}
function fmtTime(iso) {
  const d = new Date(iso)
  const z = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${z(d.getMonth() + 1)}/${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`
}
let tt
function toast(msg) {
  const t = $('toast')
  t.textContent = msg; t.hidden = false
  clearTimeout(tt); tt = setTimeout(() => (t.hidden = true), 2500)
}
