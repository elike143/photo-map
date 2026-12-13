// 把照片縮小：雲端只存長邊 2048 的壓縮版，地圖彈窗用長邊 400 的縮圖
export async function makeImages(file) {
  const bmp = await createImageBitmap(file)   // iPhone 會自動依照片方向轉正
  const image = await resize(bmp, 2048, 0.82)
  const thumb = await resize(bmp, 400, 0.75)
  const out = { image, thumb, width: bmp.width, height: bmp.height }
  bmp.close?.()
  return out
}

function resize(bmp, max, quality) {
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s)
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  c.getContext('2d').drawImage(bmp, 0, 0, w, h)
  return new Promise((ok, fail) => c.toBlob(b => (b ? ok(b) : fail(new Error('壓縮失敗'))), 'image/jpeg', quality))
}
