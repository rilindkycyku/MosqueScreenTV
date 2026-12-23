// ─── Screen health: when was the TV off, and how did it go off? ─────────────
//
// A switched-off TV cannot report that it is off. What it can do is notice it
// when it comes back: every minute it writes "still alive" to localStorage,
// and on the next start the gap since that last write is how long it was off.
// Whether the page had time to record a clean exit (`pagehide`) tells a TV
// put in standby or an app that was closed apart from a power cut, a killed
// browser or a crash. A page that was already hidden counts as a normal exit
// too: browsers often kill a background page without ever firing `pagehide`,
// and that used to be reported as a power cut.
//
// Only real screens report (lib/isRealScreen.js), not phones or previews.
//
// Reported to Sentry (src/instrument.js), with the offline transport, so a
// TV that comes back without internet still delivers the report later.
// Each kind of report has a fixed message, so it is one Sentry issue with a
// readable title; the duration and the times go in tags (`kohezgjatja`,
// `nga`, `deri`) and in the `screen_health` context.
import * as Sentry from '@sentry/react';
import { isRealScreen } from './isRealScreen';

const KEY = 'screen-health';
const ALIVE_EVERY_MS = 60 * 1000;
// Below this a gap is a reload or a short blink, not a TV that was off.
const OFF_MIN_MS = 15 * 60 * 1000;
const STANDBY_MIN_MS = 15 * 60 * 1000;
const OFFLINE_MIN_MS = 10 * 60 * 1000;

const read = () => {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
};
const write = (patch) => {
    try { localStorage.setItem(KEY, JSON.stringify({ ...read(), ...patch })); } catch (e) { /* full / private */ }
};

const fmtDuration = (ms) => {
    const min = Math.round(ms / 60000);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    if (h < 48) return `${h} orë ${min % 60} min`;
    return `${Math.floor(h / 24)} ditë ${h % 24} orë`;
};
const fmtTime = (ts) => {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// The span as tags, so the issue's event list shows it at a glance.
const spanTags = (from, to) => ({
    kohezgjatja: fmtDuration(to - from),
    nga: fmtTime(from),
    deri: fmtTime(to),
});

// Which mosque this screen belongs to, when it picked a linked profile.
const mosqueTag = () => {
    try {
        const s = JSON.parse(localStorage.getItem('tv_settings')) || {};
        return s.profileId || 'pa_profil';
    } catch (e) { return 'pa_profil'; }
};

const report = (message, { kind, level = 'info', tags = {}, context = {} }) => {
    if (!isRealScreen()) return;
    try {
        // captureEvent, not captureMessage: the SDK gives a message a
        // synthetic stack trace, and Sentry then titles the issue after the
        // function that sent it ("report") instead of the message.
        Sentry.captureEvent({
            message,
            level,
            tags: { screen_event: kind, mosque: mosqueTag(), ...tags },
            contexts: { screen_health: context },
        });
    } catch (e) { /* reporting must never break the screen */ }
};

let started = false;

export const startScreenHealth = () => {
    if (started || typeof window === 'undefined') return;
    started = true;

    const now = Date.now();
    const prev = read();

    // 1. How long was the TV off, and how did it go off?
    if (prev.lastAlive) {
        const gap = now - prev.lastAlive;
        // hiddenAt is cleared whenever the page is shown again, so one left
        // over means the page was in the background when it ended.
        const inBackground = !prev.cleanExit && !!prev.hiddenAt;
        const clean = !!prev.cleanExit || inBackground;
        if (gap >= OFF_MIN_MS) {
            report(clean ? 'Ekrani u ndez pas fikjes (mbyllje normale)' : 'Ekrani u ndez pas fikjes së papritur (rrymë / crash)', {
                kind: clean ? 'off_clean' : 'off_abrupt',
                level: clean ? 'info' : 'warning',
                tags: { shutdown: inBackground ? 'ne_sfond' : clean ? 'normal' : 'e_papritur', ...spanTags(prev.lastAlive, now) },
                context: {
                    off_minutes: Math.round(gap / 60000),
                    last_alive: new Date(prev.lastAlive).toISOString(),
                    back_on: new Date(now).toISOString(),
                    shutdown: inBackground ? 'normal (closed while in the background)' : clean ? 'normal (standby / app closed)' : 'abrupt (power cut, browser killed or crash)',
                    previous_uptime_minutes: prev.bootedAt ? Math.round((prev.lastAlive - prev.bootedAt) / 60000) : null,
                },
            });
        } else if (!clean) {
            // Back within minutes, but the page never closed normally: the
            // browser or the TV restarted it.
            report('Rinisje e papritur e ekranit (pa mbyllje normale)', {
                kind: 'restart_abrupt',
                level: 'warning',
                context: { gap_seconds: Math.round(gap / 1000), last_alive: new Date(prev.lastAlive).toISOString() },
            });
        }
    }

    // An offline period that outlived the previous page.
    if (prev.offlineSince && navigator.onLine !== false) {
        const ms = now - prev.offlineSince;
        if (ms >= OFFLINE_MIN_MS) reportOffline(prev.offlineSince, now);
        write({ offlineSince: null });
    }

    write({ bootedAt: now, lastAlive: now, cleanExit: false, hiddenAt: null });
    // Booted with no connection: the outage starts now (unless it already
    // started on the previous page and is still going).
    if (navigator.onLine === false && !read().offlineSince) write({ offlineSince: now });

    // 2. Keep the "alive" stamp fresh. Timers are throttled or frozen while
    //    the page is hidden, so the stamp stays at the moment the TV went to
    //    standby — exactly what the next start should measure from.
    setInterval(() => {
        if (document.visibilityState === 'visible') write({ lastAlive: Date.now(), cleanExit: false });
    }, ALIVE_EVERY_MS);

    // 3. Standby without the page being unloaded.
    document.addEventListener('visibilitychange', () => {
        const t = Date.now();
        if (document.visibilityState === 'hidden') {
            write({ hiddenAt: t, lastAlive: t });
            return;
        }
        const { hiddenAt } = read();
        if (hiddenAt && t - hiddenAt >= STANDBY_MIN_MS) {
            report('Ekrani ishte në standby', {
                kind: 'standby',
                tags: spanTags(hiddenAt, t),
                context: { standby_minutes: Math.round((t - hiddenAt) / 60000) },
            });
        }
        write({ hiddenAt: null, lastAlive: t, cleanExit: false });
    });

    // 4. A clean exit: standby that unloads the page, closing the app, or one
    //    of the app's own reloads.
    window.addEventListener('pagehide', () => write({ cleanExit: true, lastAlive: Date.now() }));

    // 5. Internet outages.
    window.addEventListener('offline', () => write({ offlineSince: Date.now() }));
    window.addEventListener('online', () => {
        const { offlineSince } = read();
        if (offlineSince && Date.now() - offlineSince >= OFFLINE_MIN_MS) reportOffline(offlineSince, Date.now());
        write({ offlineSince: null });
    });
};

function reportOffline(from, to) {
    report('Ekrani ishte pa internet', {
        kind: 'offline',
        tags: spanTags(from, to),
        context: { offline_minutes: Math.round((to - from) / 60000) },
    });
}

// The screen asked to stay awake and the browser refused: the usual reason a
// TV drops into standby on its own. Once per page is enough.
let wakeLockReported = false;
export const reportWakeLockRefused = (err) => {
    if (wakeLockReported) return;
    wakeLockReported = true;
    report('Wake lock u refuzua: TV-ja mund të bjerë në standby vetë', {
        kind: 'wake_lock_refused',
        level: 'warning',
        context: { error: err ? `${err.name || 'Error'}: ${err.message || err}` : 'unknown' },
    });
};
