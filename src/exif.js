// 從照片檔讀出拍攝時間、GPS、相機參數
import exifr from 'exifr'

export async function readExif(file) {
  let t = null
  try {
    // 只讀需要的區塊（基本資料、拍攝參數、GPS），速度比較快
    t = await exifr.parse(file, { tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: false, jfif: false, ihdr: false })
  } catch (e) { /* 沒有 EXIF 的檔案就當作空的 */ }
  t = t || {}
  const lat = num(t.latitude), lng = num(t.longitude)
  const taken = t.DateTimeOriginal || t.CreateDate
  return {
    takenAt: taken instanceof Date && !isNaN(taken) ? taken.toISOString() : new Date(file.lastModified || Date.now()).toISOString(),
    lat: lat != null && lng != null && !(lat === 0 && lng === 0) ? lat : null,
    lng: lat != null && lng != null && !(lat === 0 && lng === 0) ? lng : null,
    camera: [t.Make, t.Model].filter(Boolean).join(' ').trim() || null,
    lens: t.LensModel || null,
    fNumber: num(t.FNumber),
    exposure: num(t.ExposureTime),
    iso: num(Array.isArray(t.ISO) ? t.ISO[0] : t.ISO),
    focalLength: num(t.FocalLength)
  }
}

const num = v => (typeof v === 'number' && isFinite(v) ? v : null)

export function exifLine(p) {
  const parts = []
  if (p.fNumber) parts.push('f/' + (+p.fNumber).toFixed(1))
  if (p.exposure) parts.push(p.exposure < 1 ? '1/' + Math.round(1 / p.exposure) + 's' : p.exposure + 's')
  if (p.iso) parts.push('ISO ' + p.iso)
  if (p.focalLength) parts.push(Math.round(p.focalLength) + 'mm')
  return [p.camera, p.lens, parts.join('  ')].filter(Boolean).join('\n')
}
