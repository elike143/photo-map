// 10 種圖釘樣式：用 24×24 的格子畫，'c' 塗使用者的顏色、'w' 塗白色
// 每個圖示都是自己畫的簡單幾何圖形，沒有授權問題
const circle = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`
const star = (cx, cy, R, r, n = 5) => {
  let d = ''
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + i * Math.PI / n, k = i % 2 ? r : R
    d += (i ? 'L' : 'M') + (cx + k * Math.cos(a)).toFixed(2) + ' ' + (cy + k * Math.sin(a)).toFixed(2)
  }
  return d + 'z'
}
const petals = () => [0, 1, 2, 3, 4].map(i => {
  const a = -Math.PI / 2 + i * 2 * Math.PI / 5
  return circle(12 + 5 * Math.cos(a), 12 + 5 * Math.sin(a), 4.2)
}).join('')

export const PINS = [
  { id: 'dot',      name: '圓點', parts: [['c', circle(12, 12, 7)]] },
  { id: 'pin',      name: '圖釘', anchor: 'bottom', parts: [['c', 'M12 2C8.1 2 5 5.1 5 9c0 5.2 7 13 7 13s7-7.8 7-13c0-3.9-3.1-7-7-7z'], ['w', circle(12, 9, 2.6)]] },
  { id: 'camera',   name: '相機', parts: [['c', 'M4 8h3l2-2.5h6L17 8h3a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 20 19H4a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 4 8z'], ['w', circle(12, 13.3, 3.4)]] },
  { id: 'heart',    name: '愛心', parts: [['c', 'M12 20.5S3.2 15 3.2 9.1A4.5 4.5 0 0 1 12 7.2a4.5 4.5 0 0 1 8.8 1.9C20.8 15 12 20.5 12 20.5z']] },
  { id: 'star',     name: '星星', parts: [['c', star(12, 12.6, 9.5, 4)]] },
  { id: 'flower',   name: '花',   parts: [['c', petals()], ['w', circle(12, 12, 2.8)]] },
  { id: 'diamond',  name: '菱形', parts: [['c', 'M12 2.5l8 9.5-8 9.5-8-9.5z']] },
  { id: 'flag',     name: '旗子', anchor: 'bottom', parts: [['c', 'M5 2.5h2.2v19H5z'], ['c', 'M7.2 3.5h12l-3.2 4.3 3.2 4.3h-12z']] },
  { id: 'paw',      name: '腳印', parts: [['c', 'M12 12.5c3 0 6 3.6 6 6.1 0 1.8-1.6 2.4-3 2.4-1.2 0-2-.6-3-.6s-1.8.6-3 .6c-1.4 0-3-.6-3-2.4 0-2.5 3-6.1 6-6.1z' + circle(5, 10.5, 2.1) + circle(9, 6.3, 2.3) + circle(15, 6.3, 2.3) + circle(19, 10.5, 2.1)]] },
  { id: 'mountain', name: '山',   parts: [['c', 'M1.5 20L9 6.5l4.3 7.2 2.7-3.9L22.5 20z'], ['c', circle(18.5, 5, 2.2)]] }
]
export const pinById = id => PINS.find(p => p.id === id) || PINS[0]
export const PIN_IDS = PINS.map(p => p.id)

// 畫一個圖釘：外框（預設白色，地圖上用拍照的人的代表色）＋陰影，再塗本體顏色，最後畫白色細節
export function drawPin(id, color, px = 48, outline = '#fff') {
  const pin = pinById(id)
  const c = document.createElement('canvas'); c.width = c.height = px
  const g = c.getContext('2d'), s = px / 28
  g.translate(2 * s, 2 * s); g.scale(s, s)
  g.lineJoin = 'round'
  const fill = pin.parts.filter(([k]) => k === 'c').map(([, d]) => new Path2D(d))
  g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 2.5 * s
  g.strokeStyle = outline; g.lineWidth = 2.6
  fill.forEach(p => g.stroke(p))
  g.shadowColor = 'transparent'
  g.fillStyle = color; fill.forEach(p => g.fill(p))
  g.fillStyle = '#fff'; pin.parts.filter(([k]) => k === 'w').forEach(([, d]) => g.fill(new Path2D(d)))
  return c
}
