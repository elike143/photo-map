import 'maplibre-gl/dist/maplibre-gl.css'
import './style.css'
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { allPhotos, savePhoto, updatePhoto, getBlobs, deletePhoto } from './db.js'
import { readExif, exifLine } from './exif.js'
import { makeImages } from './image.js'
import { reverseGeocode } from './geocode.js'

const $ = id => document.getElementById(id)
const state = { photos: [], from: null, to: null, current: null, pending: [], pick: null }
const urls = new Map()   // 照片 id → 縮圖網址，避免一直重建

// ---------- 地圖 ----------
maplibregl.setWorkerUrl(workerUrl)   // 讓打包後的地圖背景程式找得到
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

const map = new maplibregl.Map({
  container: 'map',
  style: await loadStyle(),
  center: [121.0, 23.7],
  zoom: 6.6,
  attributionControl: { compact: true }
})
window.__map = map   // 方便測試時從外面操作
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'top-right')

map.on('load', async () => {
  map.addSource('photos', {
    type: 'geojson',
    data: toGeoJSON([]),
    cluster: true,
    clusterRadius: 44,
    clusterMaxZoom: 17
  })
  // 聚合群組：圓圈＋數字
  map.addLayer({ id: 'clusters', type: 'circle', source: 'photos', filter: ['has', 'point_count'],
    paint: {
      'circle-color': '#ff7a3d',
      'circle-radius': ['step', ['get', 'point_count'], 18, 10, 23, 50, 29],
      'circle-stroke-width': 3, 'circle-stroke-color': '#14161a'
    } })
  map.addLayer({ id: 'cluster-count', type: 'symbol', source: 'photos', filter: ['has', 'point_count'],
    layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 14 },
    paint: { 'text-color': '#1a0d05' } })
  // 單張照片圖釘
  map.addLayer({ id: 'pin', type: 'circle', source: 'photos', filter: ['!', ['has', 'point_count']],
    paint: { 'circle-color': '#ff7a3d', 'circle-radius': 9, 'circle-stroke-width': 3, 'circle-stroke-color': '#ffffff' } })

  map.on('click', 'clusters', onClusterClick)
  map.on('click', 'pin', e => openPhoto(e.features[0].properties.id))
  for (const l of ['clusters', 'pin']) {
    map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'))
    map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''))
  }
  map.on('click', onMapClickForPick)

  state.photos = await allPhotos()
  render(true)
})

function visible() {
  return state.photos.filter(p => {
    if (p.lat == null) return false
    const d = localDate(p.takenAt)
    return (!state.from || d >= state.from) && (!state.to || d <= state.to)
  })
}

function toGeoJSON(list) {
  return {
    type: 'FeatureCollection',
    features: list.map(p => ({ type: 'Feature', properties: { id: p.id }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }))
  }
}

function render(fit) {
  const list = visible()
  map.getSource('photos')?.setData(toGeoJSON(list))
  const total = state.photos.length
  $('count').textContent = total ? `${list.length} 張` + (list.length !== total ? ` / 共 ${total}` : '') : '還沒有照片，按＋匯入'
  const noLoc = state.photos.filter(p => p.lat == null)
  $('btn-noloc').hidden = !noLoc.length
  $('btn-noloc').textContent = `${noLoc.length} 張沒位置`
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

// ---------- 照片卡 ----------
async function thumbUrl(id, which = 'thumb') {
  const key = id + which
  if (urls.has(key)) return urls.get(key)
  const b = await getBlobs(id)
  if (!b) return ''
  const u = URL.createObjectURL(b[which])
  urls.set(key, u)
  return u
}

async function openPhoto(id) {
  const p = state.photos.find(x => x.id === id)
  if (!p) return
  state.current = p
  closeSheets()
  $('p-img').src = await thumbUrl(id, 'image')
  $('p-time').textContent = fmtTime(p.takenAt)
  $('p-addr').textContent = p.address || (p.lat != null ? `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : '沒有位置')
  $('p-exif').textContent = exifLine(p)
  $('p-exif').style.whiteSpace = 'pre-line'
  $('p-note').value = p.note || ''
  $('nav-row').hidden = p.lat == null
  $('p-move').textContent = p.lat == null ? '在地圖上放位置' : '移動位置'
  $('p-nav-apple').href = `https://maps.apple.com/?daddr=${p.lat},${p.lng}`
  $('p-nav-google').href = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`
  $('sheet-photo').hidden = false
  $('sheet-photo').scrollTop = 0
}

$('p-note').addEventListener('change', async () => {
  const p = state.current
  if (!p) return
  p.note = $('p-note').value.trim()
  await updatePhoto(p)
  toast('備註已儲存')
})
$('p-close').onclick = closeSheets
$('p-delete').onclick = async () => {
  const p = state.current
  if (!p || !confirm('確定刪除這張照片？刪除後無法復原。')) return
  await deletePhoto(p.id)
  state.photos = state.photos.filter(x => x.id !== p.id)
  closeSheets(); render(false); toast('已刪除')
}
$('p-move').onclick = () => {
  const p = state.current
  closeSheets()
  startPick(async (lat, lng) => {
    Object.assign(p, { lat, lng, locationSource: 'manual', address: null })
    await updatePhoto(p); render(false)
    p.address = await reverseGeocode(lat, lng)
    await updatePhoto(p)
    toast('位置已更新')
  })
}

async function openList(ids, title) {
  closeSheets()
  $('l-title').textContent = title ? `${title}（${ids.length}）` : `這裡有 ${ids.length} 張`
  const grid = $('l-grid')
  grid.replaceChildren()
  const list = ids.map(id => state.photos.find(p => p.id === id)).filter(Boolean).sort((a, b) => b.takenAt.localeCompare(a.takenAt))
  for (const p of list) {
    const img = document.createElement('img')
    img.src = await thumbUrl(p.id)
    img.alt = fmtTime(p.takenAt)
    img.onclick = () => openPhoto(p.id)
    grid.append(img)
  }
  $('sheet-list').hidden = false
}
$('l-close').onclick = closeSheets
$('btn-noloc').onclick = () => openList(state.photos.filter(p => p.lat == null).map(p => p.id), '沒有位置的照片')

// ---------- 匯入 ----------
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
    note.className = 'note-in'
    note.oninput = () => (p.note = note.value)
    note.style.cssText = 'background:#14161a;border:1px solid #2e323a;border-radius:8px;padding:8px;font-size:16px;color:inherit'
    meta.append(t, g)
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
      address: null, visibility: 'friends', createdAt: new Date().toISOString() }
    await savePhoto(photo, { image: imgs.image, thumb: imgs.thumb })
    if (tu) urls.set(photo.id + 'thumb', tu)
    state.photos.push(photo)
  }
  render(true)
  toast(`已存 ${list.length} 張`)
  // 背景慢慢補地址（每秒一筆）
  for (const p of list) {
    const photo = state.photos.find(x => x.id === p.id)
    if (photo?.lat != null && !photo.address) {
      photo.address = await reverseGeocode(photo.lat, photo.lng)
      if (photo.address) await updatePhoto(photo)
    }
  }
}

// ---------- 手動點位置 ----------
function startPick(done, cancel) {
  state.pick = { done, cancel }
  $('pick-banner').hidden = false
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
$('pick-cancel').onclick = () => {
  const c = state.pick?.cancel
  endPick(); c && c()
}

// ---------- 日期篩選 ----------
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

// ---------- 小工具 ----------
function closeSheets() {
  document.querySelectorAll('.sheet').forEach(s => (s.hidden = true))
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
  clearTimeout(tt); tt = setTimeout(() => (t.hidden = true), 2200)
}
