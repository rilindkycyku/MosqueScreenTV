import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import legacy from '@vitejs/plugin-legacy'
import { readFileSync } from 'node:fs'
import { sentryVitePlugin } from '@sentry/vite-plugin'

// package.json is the single source of truth for the version; it gets injected
// as __APP_VERSION__ and shown in the settings footer (src/lib/version.js).
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'))

// The phone remote uses WebRTC via PeerJS (public broker for signaling only),
// so there is no relay server to run here — it works on a static host (Vercel)
// and in local dev/preview alike.

// https://vitejs.dev/config/
export default defineConfig(async () => {
  if (typeof self === 'undefined') {
    global.self = global;
  }
  const { RangeRequestsPlugin } = await import('workbox-range-requests');

  return {
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version)
    },
    plugins: [
    react(),
    legacy({
      targets: [
        'defaults',
        'not IE 11',
        'Chrome >= 49',
        'Samsung >= 4',
        'Safari >= 10'
      ]
    }),
    VitePWA({
      registerType: 'autoUpdate',
      // Registered by src/lib/swUpdate.js instead, which also checks for
      // updates hourly — the injected script only registered on load.
      injectRegister: false,
      includeAssets: ['favicon.png', 'logo.png', 'og-image.png', 'silent.mp4', 'keepalive.mp4'],
      workbox: {
        // The Sentry plugin turns build source maps on; without this the
        // service worker would ship public sw.js.map / workbox-*.js.map.
        sourcemap: false,
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        navigateFallback: '/index.html', // Ensures SPA works offline for any URL
        globPatterns: ['**/*.{js,css,html,ico,png,svg,json,ttf,woff,woff2,jpg,jpeg,webp,mp4}'],
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024, // Increase to 20MB for high-res scenery
        runtimeCaching: [
          {
            // Range-request-aware cache for the keepalive videos.
            // Without rangeRequests plugin the SW returns 200 instead of 206,
            // and the <video> element stalls or refuses to play offline.
            urlPattern: /\/(?:silent|keepalive)\.mp4$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'mosque-video-cache',
              plugins: [
                new RangeRequestsPlugin()
              ],
              expiration: { maxEntries: 1, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] }
            }
          },
          {
            // Cache ALL local images from both public/images and bundled assets
            urlPattern: /\/(?:images|assets)\/.*\.(?:png|jpg|jpeg|svg|webp)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'mosque-assets-cache',
              expiration: { maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 60 }, // 60 days
              cacheableResponse: { statuses: [0, 200] }
            }
          },
          {
            // Never cache GA network calls — always send live. When a hit
            // fails anyway (dead wifi the browser still reports as online,
            // captive portal) Background Sync holds it and replays it once
            // the connection is back, instead of dropping it. Note GA stamps
            // a replayed hit at arrival time, so the app also tags its own
            // offline hits with offline_time (see src/lib/analytics.js).
            urlPattern: /^https:\/\/(?:www\.google-analytics\.com|analytics\.google\.com|region\d+\.google-analytics\.com|www\.googletagmanager\.com)\/.*/i,
            handler: 'NetworkOnly',
            options: {
              backgroundSync: {
                name: 'ga-hit-queue',
                options: { maxRetentionTime: 24 * 60 } // minutes; GA drops older hits anyway
              }
            }
          }
        ]
      },
      manifest: {
        name: 'Mosque Screen TV',
        short_name: 'Mosque TV',
        description: 'Sistemi modern për shfaqjen e kohëve të namazit',
        theme_color: '#10b981',
        background_color: '#000000',
        display: 'standalone',
        orientation: 'landscape', // Lock to landscape for TV
        icons: [
          {
            src: '/favicon.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: '/logo.png',
            sizes: '512x512',
            type: 'image/png'
          }
        ]
      }
    }),
    // Last, as the plugin's docs require. Uploads source maps so production
    // stack traces in Sentry show App.jsx:649 instead of minified names.
    // With SENTRY_AUTH_TOKEN set (Vercel env var, never committed) it emits
    // hidden source maps, uploads them and deletes them from dist/, so they
    // are never served. Without the token (local builds) it does nothing.
    // The release must match the one in src/instrument.js.
    sentryVitePlugin({
      org: 'rilind-kycyku',
      project: 'mosque-screen-tv',
      authToken: process.env.SENTRY_AUTH_TOKEN,
      release: { name: `mosque-screen-tv@${pkg.version}` },
      telemetry: false,
    })
  ],
  server: {
    host: true,
    port: 5184,
  },
  }
})
