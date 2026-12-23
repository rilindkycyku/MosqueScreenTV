// ─── Sentry: crashes and freezes on the mosque TV ───────────────────────────
//
// Imported first in main.jsx, so errors thrown while the rest of the app loads
// are caught too. Google Analytics (src/lib/analytics.js) still counts the
// errors; Sentry is where to read *why*: stack trace, the breadcrumbs that led
// to it (clicks, console, network) and the release it happened in.
//
// No Session Replay on purpose: the screen runs 24/7 on weak TV hardware, and
// recording the DOM all day costs CPU and quota for little gain.
import * as Sentry from '@sentry/react';
import { APP_VERSION } from './lib/version';
import { isRealScreen } from './lib/isRealScreen';

const DSN = import.meta.env.VITE_SENTRY_DSN;

if (DSN) {
    Sentry.init({
        dsn: DSN,
        release: `mosque-screen-tv@${APP_VERSION}`,
        environment: import.meta.env.MODE,
        // A TV often runs offline for hours. This keeps events in IndexedDB
        // and sends them once the connection is back, instead of losing them.
        transport: Sentry.makeBrowserOfflineTransport(Sentry.makeFetchTransport),
        integrations: [Sentry.browserTracingIntegration()],
        // Every trace locally, so one can be checked; a few in production —
        // a 24/7 screen would otherwise spend the free quota on page loads.
        tracesSampleRate: import.meta.env.DEV ? 1.0 : 0.05,
        // Only our own origin gets trace headers (PeerJS, GA and the Quran
        // radio streams are third parties that would reject them).
        tracePropagationTargets: [/^\//],
    });
    Sentry.setTag('display_mode', (() => {
        try {
            if (window.matchMedia('(display-mode: standalone)').matches) return 'standalone';
            if (window.matchMedia('(display-mode: fullscreen)').matches) return 'fullscreen';
        } catch (e) { /* old TV browser */ }
        return 'browser';
    })());
    Sentry.setTag('page', window.location.pathname === '/remote' ? 'remote' : 'tv');
}

// The app reloads itself to recover from a freeze (FPS below 25 for 15s) or a
// heap close to its limit. Those reloads were silent, so a screen that froze
// every day looked healthy. This reports the reason first, waits up to two
// seconds for it to go out (or reach the offline store), then reloads.
let reloading = false;
export const reportAndReload = (reason, context = {}) => {
    if (reloading) return;
    reloading = true;
    const reload = () => window.location.reload();
    if (!DSN || !isRealScreen()) { reload(); return; }
    try {
        const mem = performance && performance.memory;
        // captureEvent, not captureMessage: the latter attaches a synthetic
        // stack and Sentry titled the issue "reportAndReload" instead.
        Sentry.captureEvent({
            message: `Rifreskim automatik: ${reason}`,
            level: 'warning',
            tags: { auto_reload: reason },
            contexts: {
                recovery: {
                    ...context,
                    uptime_minutes: Math.round(performance.now() / 60000),
                    heap_used_mb: mem ? Math.round(mem.usedJSHeapSize / 1048576) : null,
                    heap_limit_mb: mem ? Math.round(mem.jsHeapSizeLimit / 1048576) : null,
                },
            },
        });
        Sentry.flush(2000).then(reload, reload);
    } catch (e) {
        reload();
    }
};
