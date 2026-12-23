// ─── Is this a real screen, or somebody looking at the page? ────────────────
//
// The "screen was off / in standby / refused the wake lock / reloaded itself"
// reports are only worth reading if they come from a TV. The first eleven
// events in Sentry were all an iPhone, a laptop, localhost and the headless
// browser that opens Vercel previews — a phone tab reopened the next day read
// as "26 hours without power". Real errors are not filtered by this: a crash
// is worth knowing about wherever it happens.
//
// It lists what is NOT a screen instead of naming the one good address, so a
// TV on another domain or a self-hosted copy on the LAN is never silenced.
const isPhone = () => {
    const ua = navigator.userAgent || '';
    if (/iPhone|iPod/.test(ua)) return true;
    // Some Android TV browsers also say "Mobile", and a 1080p Android TV is
    // only 960×540 CSS px, so the UA alone would drop real TVs. A phone also
    // has a touch screen and a short side under 500 px.
    return /Android.*Mobile/.test(ua)
        && navigator.maxTouchPoints > 0
        && Math.min(window.screen.width, window.screen.height) < 500;
};

export const isRealScreen = () => {
    try {
        if (import.meta.env.DEV) return false;
        const host = window.location.hostname;
        if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(host)) return false;
        // Per-deployment Vercel addresses: <project>-<hash>-<team>-projects.vercel.app
        if (/-projects\.vercel\.app$/.test(host)) return false;
        if (/HeadlessChrome/.test(navigator.userAgent || '')) return false;
        return !isPhone();
    } catch (e) {
        return true; // unsure on an old TV browser: better a stray report than a silent TV
    }
};
