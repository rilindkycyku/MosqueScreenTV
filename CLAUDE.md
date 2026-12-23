# CLAUDE.md

Guidance for AI assistants working in this repository. Read this before touching code.

## What this is

**MosqueScreenTV** — an information screen for mosques. React 18 + Vite SPA that turns any Smart TV
into a display showing prayer times, the next prayer's countdown, rotating verses and narrations,
announcements, and a Ramadan module.

Three things shape every decision here, and they are not the usual web-app assumptions:

1. **The target is a cheap Smart TV browser**, often years old. `@vitejs/plugin-legacy` targets
   Chrome ≥ 49 / Safari ≥ 10 / Samsung ≥ 4 for a reason. Assume no modern JS, weak GPU, little RAM.
2. **It runs 24/7 and is never closed.** The document is parsed once and then lives for weeks. Any
   leak, any unbounded array, any interval that stacks up will eventually take the screen down in a
   mosque where nobody is watching.
3. **There is no backend, and no network is assumed.** Prayer times are bundled JSON and computed
   locally. Settings live in `localStorage`. The PWA precaches everything, including the scenery
   images and the keepalive video, so a screen with dead wifi keeps working exactly as before.

The only network traffic is monitoring (Google Analytics and Sentry, see section 9) and the PeerJS broker used for *signaling only* by
the phone remote. **Never introduce a backend** and never make the display depend on a fetch.

Everything user-facing is **Albanian**. Deployed as a static SPA (`vercel.json` rewrites every
non-file route to `index.html`).

## Commands

```bash
npm install       # .npmrc sets legacy-peer-deps=true — needed, don't remove it
npm run dev       # vite --host (the --host matters: you test on a TV on the LAN)
npm run build
npm run preview
node scripts/convert-to-webp.mjs   # scale src/assets/scenery to cover 1920×1080, re-encode to webp
```

There is **no test suite and no linter configured** — `npm run build` is the only automated check,
and it passes. Verification is otherwise manual, in a browser and ideally on a real TV, and the
commit body is where you say what you checked.

A successful build is worth reading: it emits the modern bundle plus `index-legacy` and
`polyfills-legacy` chunks (that is `@vitejs/plugin-legacy` doing its job for the old TV browsers),
and Workbox reports the precache — currently **79 entries, ~13.5 MB** (the `includeAssets` files are listed twice; Workbox dedupes them). If a build
of yours drops the legacy chunks or shrinks that precache sharply, something in the PWA or legacy
config has broken.

## House style

- **Comments explain the failure they prevent.** The strongest files here (`lib/analytics.js`,
  `remote/useMosqueRemote.js`, `vite.config.js`, `remote/passcodeUtils.js`) open with a block
  comment naming what quietly broke and why the code is shaped the way it is. Match that.
- Identifiers are a **mix of Albanian and English**: `vaktet`, `xhemati`, `vaktiSot`, `neMinuta`,
  `formatDallim`, `listaNamazeve` sit alongside `settings`, `durations`, `displayMode`. Match the
  file you are editing rather than renaming across the boundary.
- Commit subjects are mixed: some conventional (`fix(tv): …`, `chore: bump version to 1.16.2`),
  some plain Albanian (`Perditesime te ndryshme`). Read `git log` and follow the nearby style.
- **Never leave English text on the screen.** UI copy is Albanian.

## Layout

```
src/
  App.jsx                  ~1100 lines: settings, the prayer-time computation, the display cycle,
                           the self-healing timers. The heart of the app.
  main.jsx                 imports instrument.js first; starts screenHealth on the TV only
  instrument.js            Sentry.init + reportAndReload() (section 9)
  index.css                Tailwind entry + global styles
  components/
    Display/               Clock, PrayerGrid, NextPrayer, ActivityBox, SilenceNotice,
                           QuranRadio, FitText
    SettingsModal/         The on-TV settings panel; sections/ is one file per tab
    KeepAwake/             Screen Wake Lock, with an invisible video as the fallback
    ConfirmDialog/, ErrorBoundary/
  remote/                  The phone remote: TV-side hook, phone-side page, passcode hashing
  data/                    Bundled JSON — prayer times, narrations, names, config, profiles
  lib/                     analytics.js, screenHealth.js, isRealScreen.js, version.js, settingsBackup.js,
                           swUpdate.js, profiles.js
  assets/scenery/          Background images (webp)
scripts/convert-to-webp.mjs
public/                    favicon, logo, og-image; silent.mp4 (webOS/Tizen keepalive),
                           keepalive.mp4 (video-only keepalive everywhere else)
public/images/             Textures
```

### The data files

| File | What it holds |
|---|---|
| `vaktet-e-namazit.json` | Kosovo prayer-time calendar: one row per day, `"Date": "1-Jan"`, times as `H:mm` strings, plus `Festat` and `Shenime` |
| `vaktet-e-namazit-al.json` | The same for Albania; `settings.location` (`ks`/`al`/`mk`/`custom`) picks between them |
| `vaktet-e-namazit-mk.json` | The same for North Macedonia (Skopje). Copied from the Flutter app's `vaktet-e-namazit-nmkd.json`; its first row is a `{"_mosque": ...}` metadata row with no `Date`, filtered out in `App.jsx` |
| `hadithe.json` | `{ a: [...] }` of verses and narrations: `textContent`, `reference`, `type`, `tags[]` |
| `esmaul-husna.json` | The names, filtered at import to those with a `translations.sq` |
| `config.json` | The factory defaults for every setting — `tvOptions`, `durations`, `iqamah`, `ramazan` |
| `profiles.json` | Per-mosque presets picked from the settings panel; `.json.example` documents the shape |

Prayer times are **data, not a calculation** — the calendars are authored elsewhere and shipped.
Updating them is a patch release, not a feature.

**The fourth calendar is the mosque's own, uploaded from the phone.** `location: 'custom'` reads
rows from `localStorage` key `tv_custom_vaktet` (`lib/customVaktet.js`), not from tv_settings, so
the ~60 KB of times does not ride along every SETTINGS_SYNC; it is in `settingsBackup.js`'s KEYS.
The phone converts the MyMosq CSV itself (`lib/mymosqConverter.js`, a hand-kept copy of the
KohetENamazitWatchOS web/Dart converters — Sabahu = Imsaku + 20) and sends `SET_CUSTOM_VAKTET`.
The TV runs `normalizeCustomVaktet()` on what arrives *and* on what it reads back: it rejects bad
rows, fills every day of the year (29 Feb included, from the nearest earlier day — App.jsx falls
back to the first row when today is missing) and takes Festat/Shenime from the Kosovo calendar.
`'custom'` with nothing stored falls back to Kosovo. Factory reset deletes the upload.

**`hadithe.json` originates upstream, not here.** It is written by the `KohetENamazitWatchOS`
repository's `tools/build_hadithe.py` via `--tv-out ../MosqueScreenTV/src/data/hadithe.json`. The
`type` and `tags` fields (including `xhuma`) are produced there, which is why the Friday filter
works at all — so a lasting content change belongs in that repo's `narrations_*.py` or its curated
seed, not in this file.

Caveat worth knowing before you rely on that: **the upstream generator is currently broken** — it
still expects a flat `assets/quran.json` that the app replaced with per-language directories, so it
fails on startup and cannot regenerate anything today. In practice that means an edit made here will
*not* be overwritten any time soon, but it also means this file has silently drifted from being a
build artifact to being hand-maintained. Prefer fixing the generator upstream over entrenching edits
here.

## Architecture rules

### 1. Everything is local and synchronous

The whole day's schedule — Imsaku, Sabahu, Lindja, Dreka, Xhumaja, Ikindia, Akshami, Jacia, plus
Ramadan's Teravia and night prayer — is derived from bundled JSON in `useMemo`s in `App.jsx`. No
fetch is on the path to drawing a prayer time, and none may be added. A screen with no internet must
show exactly what a screen with internet shows.

### 2. Settings: defaults in `config.json`, live state in `localStorage`

`config.json` holds the shipped defaults. The running settings are one `tv_settings` object in
`localStorage`, and Reset writes the defaults back. `profiles.json` entries are *partial*: picking one
resets every mosque-specific key to its default and lays the profile over that (`lib/profiles.js`,
shared by the TV panel and the phone remote), so nothing from the previous mosque survives.

A pick also **links** the screen to the profile: `linkedProfilePatch(id)` stores `profileId` and
`profileBase` (what the profile gave then, as a JSON *string* so the remote's deep merge replaces it).
On every start `syncLinkedProfile()` in the `useState` initializer does a three-way merge per key —
a value nobody touched follows the profile, a value changed by hand stays. That is how an edit to
`profiles.json` reaches deployed screens without anyone re-picking: release → hourly SW check →
safe reload → sync. No fetch is involved. A profile removed from the file leaves its screens as they
are; a factory reset drops the link.

Patches from the phone remote go through a **deep merge** — plain objects merge recursively,
everything else is replaced — so changing one key inside `durations`, `iqamah` or `ramazan` doesn't
wipe its siblings. Use it; a shallow spread is a bug here.

`saveToSafety` keeps a last-known-good copy under `safety_*` keys, so a bad state can't leave the
screen blank.

`lib/settingsBackup.js` copies `tv_settings`, the passcode hash and the room guid into IndexedDB
and Cache Storage on every change, and `main.jsx` awaits `restoreFromBackup()` before rendering.
A power cut can corrupt Chromium's localStorage database, which Chromium then deletes outright;
this is what brings the screen back as it was. Any new key the TV cannot do without belongs in
its `KEYS` list.

### 3. Self-healing is a feature, not a hack

The app watches itself and reloads when it can do so unnoticed:

- A reload only when there is a reason — a new version is ready, the JS heap is past 75% of its
  limit (or, where the browser reports no memory, the page has run 24 h) — and a reload if frame
  timing degrades for ~15 s. Every reload drops the Screen Wake Lock for a moment, and on an
  Android TV whose screen-off timeout expired days ago that moment can be enough to send it to
  sleep, so never add a blind periodic reload back.
- One exception to the online gate: a heap past **90%** is checked every minute and may reload
  offline, but only while a service worker controls the page (it serves the precached page; without
  one the reload would land on the browser's error page).
- **Both are gated on `!isNearPrayer` and `navigator.onLine`** and only fire while the screen is in
  its idle rotation, never during a countdown and never while settings are open. A reload during the
  minute before Sabah is the one thing this must never do.

If you add another self-heal path, gate it the same way.

New releases ride the same gate. `lib/swUpdate.js` registers the service worker itself
(`injectRegister: false`), checks for a new `sw.js` hourly, and only flags an update once the new
worker controls the page; the smart-reload check in `App.jsx` then reloads at the next safe minute.
A screen is never navigated, so without that hourly check it would only ever see a release after
one of its own reloads, and then only on the reload after that.

### 4. TV rendering discipline

- Isolate anything that ticks. The clock re-renders every second and must not drag the rest of the
  tree with it — that is why `Clock` is its own memoized component.
- Prefer `React.memo`, `useMemo` and `useCallback` here even where they'd be noise in an ordinary
  app; on this hardware they are the difference between smooth and visibly stuttering.
- Keep animation on the GPU (transform/opacity). Framer Motion is available; layout-animating a
  large tree is not.
- `FitText` handles text that must fill a fixed box across wildly different screen sizes — use it
  instead of hand-tuned font sizes.

### 5. Input: remote control first, keyboard second

The screen is driven by a TV remote. Enter/OK opens settings; `s` / `m` do the same from a keyboard,
and `r` reloads. Anything reachable only by mouse or by hover is unreachable for the actual user.
Every new control needs a key path.

### 6. The phone remote

`remote/useMosqueRemote.js` (TV side) and `remote/RemotePage.jsx` (phone side) talk over **WebRTC
via PeerJS**. The public PeerJS broker is used for **signaling only** — the TV↔phone data is
peer-to-peer, which is what lets the whole thing live on a static host.

- The TV registers under `mosquetv-<room guid>`; the guid is persisted in `localStorage` and carried
  in the QR URL as `room`.
- Auth is a short-lived rotating token (5 min) **or** a passcode. The raw passcode is never stored —
  only its SHA-256 hash, with a pure-JS fallback because `crypto.subtle` doesn't exist over plain
  HTTP on a local network.
- Messages are a small typed set (`AUTH`, `AUTH_OK`, `AUTH_FAIL`, settings patches, `RELOAD_PAGE`,
  `SET_CUSTOM_VAKTET` / `CLEAR_CUSTOM_VAKTET` → `CUSTOM_VAKTET_RESULT`; the stored calendar's summary
  rides in `STATE_SYNC.customVaktet`). An older TV ignores a type it doesn't know, so the phone
  times out its wait for `CUSTOM_VAKTET_RESULT` rather than hang.
- Keep PeerJS on its default `binary` serialization: it chunks messages over 16 300 bytes, which the
  ~45 KB calendar needs. The `json` serialization refuses anything that size.
  Adding one means handling it on both sides and keeping older builds tolerant of what they don't
  know.

### 7. Offline is the default, so caching is deliberate

`vite.config.js` is worth reading before you touch the PWA config. Three non-obvious pieces:

- The keepalive videos are cached through **`RangeRequestsPlugin`**. Without it the service
  worker answers `200` where the `<video>` element needs `206`, and the video stalls offline —
  which lets the TV sleep.
- `maximumFileSizeToCacheInBytes` is raised to 20 MB for the high-resolution scenery.
- Analytics is `NetworkOnly` with **Background Sync**, so a hit made during a dead connection is
  replayed rather than dropped.

`lib/analytics.js` then tags replayed hits with `offline_replay` / `offline_time`, because GA4
stamps a hit when it *arrives* — without that, last night's power cut looks like it happened at
breakfast. It also re-sends `page_view` after the GA4 session timeout and beats a heartbeat, because
on a screen that is never closed the single mount-time hit is otherwise the only one GA ever sees.

### 8. Keeping the screen on

`components/KeepAwake/KeepAwake.jsx` owns it; its header comment has the details. Outside
webOS/Tizen the Screen Wake Lock is the lock and **no media element exists while it is held** — a
playing `<video>` is what Android TV browsers hang their player UI on (the mosque's
`com.internet.tvbrowser` opens any video it detects in its own full-screen player). Android WebView
grants the Wake Lock like Chrome 84+, over HTTPS. Only without a usable Wake Lock (no API, or two
refusals in a row) does a video take over, and it must meet Chromium's video wake-lock rule
(audible, or >20% of the viewport and >75% on screen), which is why it is full-screen with opacity 0
and has no audio track. That fallback is **off by default** and only runs with `keepaliveVideo: true`, and the Ekrani
panel shows what is holding the screen right now. webOS/Tizen keep the older tricks unchanged. Android TV's no-input auto power-off ignores
every wake lock; that one is a TV setting (see the README), not something code can fix.

### 9. Monitoring: Google Analytics counts, Sentry explains

Nobody watches these screens, so the only way to learn that one froze, crashed or went dark is for
it to say so. Two tools, two jobs:

- **Google Analytics** (`lib/analytics.js`, property `G-76Y1SQYZC1`) answers *how many screens and
  for how long*. `CONSENT_DEFAULT_GRANTED` is `true` on purpose: nothing in the app writes
  `cookie-consent`, and with consent denied GA4 keeps cookieless pings out of every report,
  Realtime included — the property showed "No data received" for months while screens ran daily.
  Each TV now keeps one `_ga` client id, so active users ≈ screens. `logError()` sends GA4's
  `exception` event (deduplicated 30 min, at most 20 an hour, so an error inside a 1-second
  interval cannot flood it).
- **Sentry** (`src/instrument.js`, org `rilind-kycyku`, project `mosque-screen-tv`) answers *why*.
  It uses the **offline transport** (IndexedDB), so a TV that crashes without internet reports
  later. No Session Replay: recording the DOM all day on weak TV hardware costs CPU and quota.
  Tracing is 1.0 locally, 0.05 in production. The DSN is in the committed `.env.production` /
  `.env.development` (a DSN is public by design); IP storage is turned off in the Sentry project.

What reaches Sentry beyond uncaught errors:

- **`ErrorBoundary`** sends what it catches, tagged with the nearest React component.
- **`reportAndReload(reason)`** in `instrument.js` replaces the silent `window.location.reload()` of
  the two *abnormal* self-heals — FPS under 25 for 15 s (`ngecje_fps`) and heap past 90%
  (`memorie_kritike`). It reports, waits up to 2 s for the send, then reloads. The 6-hourly fresh
  page and the update reload stay silent; they are routine. A new abnormal reload should go
  through it too.
- **`lib/screenHealth.js`** — a switched-off TV cannot report that it is off, so it is noticed on
  the way back. A "still alive" stamp is written to `localStorage` (`screen-health`) every minute;
  on the next start the gap is how long it was off, and whether `pagehide` recorded a clean exit
  tells standby / app closed (`shutdown: normal`) from a power cut, killed browser or crash
  (`e_papritur`). A page killed while already hidden never fires `pagehide`; the leftover `hiddenAt`
  marks it `ne_sfond`, a normal exit. It also reports standby (page hidden > 15 min), internet outages (> 10 min, even
  across a reload) and a refused Wake Lock (from `KeepAwake`). Thresholds are 15 min so the app's
  own reloads never count. It runs on the TV only, never on `/remote`.

The `screenHealth` and `reportAndReload` reports are sent by real screens only:
`lib/isRealScreen.js` drops phones, localhost/dev, headless browsers and per-deployment Vercel URLs.
It is an exclusion list on purpose, so a TV on an unknown domain still reports. Uncaught errors are
not filtered.

Rules for these reports: **each kind has a fixed message** so Sentry groups it into one issue, and
the variable parts go in tags (`kohezgjatja`, `nga`, `deri`, `mosque` = the linked `profileId` or
`pa_profil`). They are sent with `captureEvent`, not `captureMessage` — the latter attaches a
synthetic stack and Sentry then titles the issue after the calling function ("report").

**Source maps** are uploaded by `@sentry/vite-plugin` (last in `vite.config.js`) only when
`SENTRY_AUTH_TOKEN` is set — a Secret env var on Vercel, Production only, never in the repo
(`.env.sentry-build-plugin` is gitignored for local use). It emits hidden maps, uploads them and
deletes them from `dist/`; Workbox's own `sourcemap: false` keeps `sw.js.map` out too. The release
name `mosque-screen-tv@<version>` must match in `instrument.js` and `vite.config.js`. Local builds
without the token just print a warning.

To read Sentry from a terminal: the `sentry` CLI (`sentry issue list rilind-kycyku/mosque-screen-tv
--period 24h -f` — `-f` skips its cache).

## Releases

`package.json` `version` is the single source of truth. `vite.config.js` injects it as
`__APP_VERSION__`, `src/lib/version.js` reads it (with a `"0.0.0"` fallback), and the settings
footer shows it.

1. Bump `version` — minor for a new capability, patch for fixes, optimizations and **data updates**.
2. Add a row at the top of the `CHANGELOG.md` table: version, date, commit hash, one-line Albanian
   description. Documentation-only commits and PR merge commits do not raise the version.
3. Update `README.md` if the feature table or the settings screenshots changed.

## Gotchas

- **`.npmrc` sets `legacy-peer-deps=true`.** Installs fail without it.
- `vite.config.js` shims `global.self` before importing `workbox-range-requests`, which is why the
  config is an async function. Don't "simplify" it back to a plain object.
- Friday is special: the rotation switches to the `xhuma`-tagged entries only, and falls back to the
  full pool if that list is ever empty — the screen must never go blank on a Friday.
- `appMode` is `mosque` or `home`, and it changes what is even shown (congregation times, the
  silence notice, the night prayer). Test both when touching the schedule.
- `profiles.json` contains **real mosque data** for deployed screens. Adding a profile is a content
  change; don't reshape it without updating `profiles.json.example` too.
- Prayer times are `H:mm` strings, sometimes without a leading zero (`"5:41"`). Parse via the
  existing `neMinuta` / `ne24h` helpers rather than `Date` or string comparison.
- Scenery images are committed as `.webp`. `scripts/convert-to-webp.mjs` is a manual tool, not part
  of the build, and its delete-the-original line is commented out on purpose. Run every new image
  through it: Chromium decodes a WebP at full size, so a camera-sized photo is a 100 MB+ bitmap —
  on a 1 GB TV that gets the renderer killed, and a crashed tab lets the TV fall asleep.
