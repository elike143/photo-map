// 用 OpenStreetMap 的 Nominatim 反查地址；它規定每秒最多查一次，所以排隊
// 使用規範要求能「不更新 App 就關掉」：雲端 app_settings 的 geocode_enabled 設成 false 就停止查詢
import { sb } from './cloud.js'

let last = 0
let enabled = null   // 每次打開 App 只問一次雲端
async function isEnabled() {
  if (enabled !== null) return enabled
  enabled = true
  if (sb) {
    try {
      const { data } = await sb.from('app_settings').select('value').eq('key', 'geocode_enabled').maybeSingle()
      if (data && data.value === false) enabled = false
    } catch { /* 查不到開關就照常使用 */ }
  }
  return enabled
}

export async function reverseGeocode(lat, lng) {
  if (!(await isEnabled())) return null
  const wait = Math.max(0, last + 1100 - Date.now())
  last = Date.now() + wait
  if (wait) await new Promise(r => setTimeout(r, wait))
  try {
    const u = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=zh-TW&lat=${lat}&lon=${lng}`
    const r = await fetch(u)
    if (!r.ok) return null
    const j = await r.json()
    return shorten(j) || j.display_name || null
  } catch { return null }
}

// 輸入地址或地名找位置（最多 5 筆）。照 Nominatim 規定：按搜尋才查，不做邊打邊查
export async function searchPlace(q) {
  q = String(q || '').trim()
  if (!q) return []
  if (!(await isEnabled())) throw new Error('地址搜尋暫時關閉')
  const wait = Math.max(0, last + 1100 - Date.now())
  last = Date.now() + wait
  if (wait) await new Promise(r => setTimeout(r, wait))
  const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&accept-language=zh-TW&q=${encodeURIComponent(q)}`
  const r = await fetch(u)
  if (!r.ok) throw new Error('搜尋失敗，請稍後再試')
  return (await r.json()).map(j => ({ lat: +j.lat, lng: +j.lon, label: shorten(j) || j.display_name }))
    .filter(x => isFinite(x.lat) && isFinite(x.lng))
}

// 台灣的門牌資料有的已經帶「號」（例如 233號），有的只有數字
const houseNo = n => !n ? '' : /號$/.test(n) ? n : n + '號'

// 把「門牌, 路, 區, 市, 郵遞區號, 臺灣」整理成「臺北市大安區某某路」這種台灣習慣的順序
function shorten(j) {
  const a = j.address || {}
  const city = a.city || a.county || a.state || ''
  const dist = a.suburb || a.city_district || a.town || a.village || ''
  const road = a.road || a.pedestrian || ''
  const place = j.name && j.name !== road ? j.name : ''
  const s = [city, dist, road, houseNo(a.house_number)].join('')
  return (s + (place ? ' ' + place : '')).trim()
}
