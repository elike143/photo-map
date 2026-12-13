import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages 會放在 https://elike143.github.io/photo-map/ 底下
export default defineConfig({
  base: '/photo-map/',
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1600, target: 'es2022' },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        name: '攝影地圖',
        short_name: '攝影地圖',
        description: '把照片放到地圖上，記住在哪裡拍了什麼',
        lang: 'zh-Hant-TW',
        display: 'standalone',
        start_url: '/photo-map/',
        scope: '/photo-map/',
        theme_color: '#14161a',
        background_color: '#14161a',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg}'],
        navigateFallbackDenylist: [/privacy\.html/, /terms\.html/],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            // 地圖底圖：看過的區域存起來，沒網路也看得到
            urlPattern: ({ url }) => url.hostname === 'tiles.openfreemap.org',
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'map-tiles',
              expiration: { maxEntries: 3000, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] }
            }
          }
        ]
      }
    })
  ]
})
