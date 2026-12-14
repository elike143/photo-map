# 攝影地圖

把 iPhone 拍的照片匯入，自動讀出拍攝時間、GPS 位置、相機參數，放到地圖上。加到 iPhone 主畫面就能當 App 用（PWA）。

- 線上使用：https://elike143.github.io/photo-map/
- 程式原始碼：https://github.com/elike143/photo-map

## 功能

- 從相簿一次匯入多張照片，讀 EXIF（時間、GPS、相機、鏡頭、光圈、快門、ISO、焦距）
- 沒有 GPS 的照片可以在地圖上點一下放位置，也能之後再移動
- 自動反查地址（OpenStreetMap Nominatim）
- 地圖圖釘，靠太近時聚合成數字群組
- 依日期篩選、備註、刪除
- 一鍵用 Apple 地圖或 Google 地圖導航回拍攝點
- Google 登入，照片壓縮後存到 Supabase，換手機登入就找得回來
- 好友：用 10 碼邀請碼互加（可隨時換新碼），加了之後互看照片；「選取好友」決定地圖上顯示誰的照片，圖釘依人分色
- 單張照片可設成「只有我看得到」
- 分享連結：對方不用登入就能看那一張照片並導航；連結 180 天後失效，照片主人可撤銷
- 離線：已同步的照片和看過的地圖區域沒網路也能看；沒網路時匯入的照片會排隊，連上網路自動上傳

`src/config.js` 沒填 Supabase 設定時，App 會以單機模式執行（不用登入，資料只存在手機）。

## 雲端設定

1. 在 Supabase 的 SQL Editor 執行 `supabase/schema.sql`（建立資料表、權限規則、照片儲存空間）。這份可以重複執行，程式更新後整份再跑一次就會套用新規則
2. 開啟 Google 登入，把網址加到 Authentication → URL Configuration
3. 把 Project URL 和 Publishable key 填進 `src/config.js`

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
| 帳號、資料庫、照片儲存 | [Supabase](https://supabase.com) |
