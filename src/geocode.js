// 用 OpenStreetMap 的 Nominatim 反查地址；它規定每秒最多查一次，所以排隊
let last = 0
export async function reverseGeocode(lat, lng) {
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

// 把「門牌, 路, 區, 市, 郵遞區號, 臺灣」整理成「臺北市大安區某某路」這種台灣習慣的順序
function shorten(j) {
  const a = j.address || {}
  const city = a.city || a.county || a.state || ''
  const dist = a.suburb || a.city_district || a.town || a.village || ''
  const road = a.road || a.pedestrian || ''
  const place = j.name && j.name !== road ? j.name : ''
  const s = [city, dist, road, a.house_number ? a.house_number + '號' : ''].join('')
  return (s + (place ? ' ' + place : '')).trim()
}
