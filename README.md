# 攝影地圖

把 iPhone 拍的照片匯入，自動讀出拍攝時間、GPS 位置、相機參數，放到地圖上。加到 iPhone 主畫面就能當 App 用（PWA）。

## 現在能做什麼（階段 1：單機版）

- 從相簿一次匯入多張照片，讀 EXIF（時間、GPS、相機、鏡頭、光圈、快門、ISO、焦距）
- 沒有 GPS 的照片可以在地圖上點一下放位置，也能之後再移動
- 自動反查地址（OpenStreetMap Nominatim）
- 地圖圖釘，靠太近時聚合成數字群組
- 依日期篩選、備註、刪除
- 一鍵用 Apple 地圖或 Google 地圖導航回拍攝點
- 資料存在手機本機（IndexedDB）；看過的地圖區域沒網路也能看

## 匯入時記得打開「位置」

iOS 17 以後，Safari 選照片畫面上有「選項」，裡面的「位置」要打開，照片才會帶著 GPS。
沒打開的話 iOS 會把位置拿掉（參考 [WebKit bug 257534](https://bugs.webkit.org/show_bug.cgi?id=257534)）。

## 開發

```bash
npm install
npm run dev      # 開發伺服器，網址是 http://localhost:5173/photo-map/
npm run build    # 打包到 dist/
```

## 用到的東西

| 用途 | 套件 / 服務 |
| --- | --- |
| 地圖 | [MapLibre GL JS](https://maplibre.org) + [OpenFreeMap](https://openfreemap.org) 底圖 |
| 讀 EXIF | [exifr](https://github.com/MikeKovarik/exifr) |
| 本機資料庫 | [idb](https://github.com/jakearchibald/idb) |
| PWA | [vite-plugin-pwa](https://vite-pwa-org.netlify.app) |
