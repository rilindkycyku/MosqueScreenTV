import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { HiCog } from "react-icons/hi";
// Components
import vaktetKS from './data/vaktet-e-namazit.json';
import vaktetAL from './data/vaktet-e-namazit-al.json';
import vaktetMKRaw from './data/vaktet-e-namazit-mk.json';

// The Macedonia calendar opens with a {"_mosque": ...} metadata row that has
// no Date. Every lookup below splits v.Date, and the today/tomorrow fallback
// is vaktet[0], so that row would crash the screen or show as today.
const vaktetMK = vaktetMKRaw.filter((v) => v && v.Date);
import config from './data/config.json';
import haditheData from './data/hadithe.json';
import esmaulData from './data/esmaul-husna.json';
const validEsmaulData = esmaulData.filter(e => e.translations?.sq);
import ErrorBoundary from './components/ErrorBoundary/ErrorBoundary';
import SettingsModal from './components/SettingsModal/SettingsModal';
import ConfirmDialog from './components/ConfirmDialog/ConfirmDialog';
import QuranRadio from './components/Display/QuranRadio';
import Clock from './components/Display/Clock';
import PrayerGrid from './components/Display/PrayerGrid';
import NextPrayer from './components/Display/NextPrayer';
import ActivityBox from './components/Display/ActivityBox';
import SilenceNotice from './components/Display/SilenceNotice';
import ProhibitedNotice from './components/Display/ProhibitedNotice';
import KeepAwake from './components/KeepAwake/KeepAwake';
// Vercel Analytics
import { Analytics } from '@vercel/analytics/react';
// Google Analytics
import { initGA, logPageView, logEvent } from './lib/analytics';
import { reportAndReload } from './instrument';
import { syncLinkedProfile } from './lib/profiles';
// Remote control
import { backupSettings } from './lib/settingsBackup';
import { normalizeCustomVaktet, loadCustomVaktet, saveCustomVaktet, clearCustomVaktet, summarizeCustomVaktet } from './lib/customVaktet';
import { isUpdateReady } from './lib/swUpdate';
import { useMosqueRemote } from './remote/useMosqueRemote';

// On Fridays the screen shows only the Jumu'ah-tagged verses and narrations.
// Both pools are derived once and cached, since the source list is large.
const XHUMA_TAG = 'xhuma';
const allHadithe = haditheData.a ?? [];
const xhumaHadithe = allHadithe.filter(h => h.tags?.includes(XHUMA_TAG));

/** The entries the display should rotate through today. */
const getHadithPool = (date = new Date()) => {
    // Fall back to the full list if the data ever ships without tagged entries,
    // so the screen is never left blank on a Friday.
    if (date.getDay() === 5 && xhumaHadithe.length) return xhumaHadithe;
    return allHadithe;
};

// Module-level pure utilities (never re-created)
const neMinuta = (ora) => {
    if (!ora) return 0;
    const [h, m] = ora.split(":").map(Number);
    return h * 60 + m;
};

const ne24h = (ora) => {
    if (!ora) return "—";
    const [h, m] = ora.split(":").map(Number);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

// The three daily windows (in minutes-since-midnight) during which prayer is
// forbidden: sunrise, solar zenith/Dhuhr, and sunset. Mirrors
// KohetENamazitWatchOS's AppConstants.getProhibitedTimes — same offsets
// (~15 min around sunrise/sunset, ~10 min before Dhuhr), same source fields
// (Lindja/Dreka/Akshami), so the two apps agree on when this window is active.
const getProhibitedWindows = (vaktiSot) => {
    if (!vaktiSot) return [];
    const windows = [];
    if (vaktiSot.Lindja) {
        const start = neMinuta(vaktiSot.Lindja);
        windows.push({ id: "sunrise", label: "Lindja e Diellit", start, end: start + 15 });
    }
    if (vaktiSot.Dreka) {
        const end = neMinuta(vaktiSot.Dreka);
        windows.push({ id: "zenith", label: "Zenithi (para Drekës)", start: end - 10, end });
    }
    if (vaktiSot.Akshami) {
        const end = neMinuta(vaktiSot.Akshami);
        windows.push({ id: "sunset", label: "Perëndimi i Diellit", start: end - 15, end });
    }
    return windows;
};

const formatDallim = (min) => {
    if (min <= 0) return "0m";
    const o = Math.floor(min / 60);
    const m = min % 60;
    let res = "";
    if (o > 0) res += `${o}h `;
    if (m > 0 || o === 0) res += `${m}m`;
    return res.trim();
};

// Safety backup: persists last-known valid state to localStorage
const saveToSafety = (key, data) => {
    try { localStorage.setItem(`safety_${key}`, JSON.stringify(data)); } catch (e) {}
};

// Deep-merge a settings patch (from the phone remote) into the current settings.
// Plain objects are merged recursively; everything else is replaced. This keeps
// nested groups like durations/ramazan/iqamah intact when only one key changes.
const isPlainObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const mergeSettings = (base, patch) => {
    const out = { ...base };
    for (const [k, v] of Object.entries(patch)) {
        out[k] = isPlainObject(v) && isPlainObject(base[k]) ? mergeSettings(base[k], v) : v;
    }
    return out;
};

// Shared prayer label helper used by both updateNextPrayer and listaNamazeve
const getPrayerLabel = (id, { isR, isHome, isFriday }) => {
    if (id === 'Imsaku') return isR ? (isHome ? "Syfyri" : "Syfyri (Imsaku)") : "Imsaku";
    if (id === 'Akshami') return isR ? (isHome ? "Iftari" : "Iftari (Akshami)") : "Akshami";
    if (id === 'Jacia') return isR ? (isHome ? "Jacia" : "Teravia (Jacia)") : "Jacia";
    if (id === 'Sabahu' && isR && !isHome) return "Sabahu";
    if (id === 'Dreka' && isFriday && !isHome) return "Xhumaja";
    if (id === 'Xhuma1') return "Xhumaja";
    if (id === 'Xhuma2') return "Xhumaja II";
    if (id === 'NamazNate') return "Namaz i Natës";
    return id;
};

export default function App() {
    const [vaktiSot, setVaktiSot] = useState(null);
    const [infoTani, setInfoTani] = useState(null);
    const [currentHadith, setCurrentHadith] = useState(null);
    const [currentEsmaul, setCurrentEsmaul] = useState(null);

    // Unified Settings State
    const [settings, setSettings] = useState(() => {
        // A corrupt value must fall back to defaults, not crash the screen.
        let parsed = {};
        try {
            const saved = localStorage.getItem('tv_settings');
            if (saved) parsed = JSON.parse(saved) || {};
        } catch (e) { parsed = {}; }

        const built = {
            ...config.tvOptions,
            customMsg: "",
            ...parsed,
            durations: {
                ...config.tvOptions.durations,
                ...(parsed.durations || {})
            },
            ramazan: {
                ...config.ramazan,
                ...(parsed.ramazan || {})
            },
            iqamah: {
                ...config.tvOptions.iqamah,
                ...(parsed.iqamah || {})
            }
        };

        // A screen linked to a profile picks up what changed in profiles.json
        // since the last start, keeping anything changed by hand (lib/profiles.js).
        const synced = syncLinkedProfile(built);
        if (!synced) return built;
        try { localStorage.setItem('tv_settings', JSON.stringify(synced)); } catch (e) { /* full or blocked; applied in memory anyway */ }
        return synced;
    });

    // The mosque's own calendar uploaded from the phone (lib/customVaktet.js),
    // used while settings.location === 'custom'.
    const [customVaktet, setCustomVaktet] = useState(loadCustomVaktet);
    const customVaktetInfo = useMemo(() => summarizeCustomVaktet(customVaktet), [customVaktet]);

    const [tempSettings, setTempSettings] = useState(settings);
    const [displayMode, setDisplayMode] = useState('hadith');
    const [showSettings, setShowSettings] = useState(false);
    const [activeTab, setActiveTab] = useState('identity');
    const [showConfirm, setShowConfirm] = useState(false);
    const [confirmConfig, setConfirmConfig] = useState({ title: "", message: "", action: null });
    const [scale, setScale] = useState(1);
    const [isNightDimmed, setIsNightDimmed] = useState(false);
    // Manual night-dim override from the remote: null = follow auto schedule,
    // true/false = forced until toggled back to auto.
    const [nightDimOverride, setNightDimOverride] = useState(null);
    // Temporary silence-warning boost: timestamp (ms) until which the warning is
    // forced on, regardless of the normal schedule. null/expired = normal.
    const [silenceBoostUntil, setSilenceBoostUntil] = useState(null);
    // nextHadith queues a new hadith to swap in at the next cycle start (seamless swap)
    const [nextHadith, setNextHadith] = useState(null);
    const [nextEsmaul, setNextEsmaul] = useState(null);
    // Ref mirrors currentHadith so the refresh timer can read it without being a dep
    const currentHadithRef = useRef(null);
    const currentEsmaulRef = useRef(null);

    // Remote control — stable ref pattern keeps onCommand identity fixed so
    // useMosqueRemote's peer setup never re-runs due to handler recreation.
    const remoteCommandRef = useRef(null);
    remoteCommandRef.current = (cmd) => {
        switch (cmd.type) {
            case 'SHOW_HADITH':        setDisplayMode('hadith'); break;
            case 'SHOW_QURAN':         setDisplayMode('esmaul'); break;
            case 'SHOW_PRAYER_TIMES':  setDisplayMode('hadith'); break;
            case 'SHOW_ANNOUNCEMENTS': setDisplayMode(settings.customMsg ? 'custom' : 'message'); break;
            case 'SHOW_CLOCK':         break; // clock is always visible in header
            case 'TOGGLE_FULLSCREEN':
                if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
                else document.documentElement.requestFullscreen().catch(() => {});
                break;
            case 'RELOAD_PAGE': window.location.reload(); break;
            case 'SILENCE_BOOST':
                setSilenceBoostUntil(prev => (prev && Date.now() < prev) ? null : Date.now() + 10 * 60 * 1000);
                break;
            case 'TOGGLE_NIGHT_DIM':
                setNightDimOverride(!isNightDimmed);
                break;
            case 'NEXT_CONTENT': {
                const modes = ['hadith', 'esmaul'];
                if (settings.showQr !== false && durations.qr > 0) modes.push('qr');
                const hasMsg = vaktiSot?.Festat || vaktiSot?.Shenime;
                if (hasMsg && durations.announcement > 0) modes.push('message');
                if (settings.customMsg && durations.notification > 0) modes.push('custom');
                const idx = modes.indexOf(displayMode);
                if (idx >= 0) setDisplayMode(modes[(idx + 1) % modes.length]);
                break;
            }
            case 'PREV_CONTENT': {
                const modes = ['hadith', 'esmaul'];
                if (settings.showQr !== false && durations.qr > 0) modes.push('qr');
                const hasMsg = vaktiSot?.Festat || vaktiSot?.Shenime;
                if (hasMsg && durations.announcement > 0) modes.push('message');
                if (settings.customMsg && durations.notification > 0) modes.push('custom');
                const idx = modes.indexOf(displayMode);
                if (idx >= 0) setDisplayMode(modes[(idx - 1 + modes.length) % modes.length]);
                break;
            }
            case 'ANNOUNCEMENT_TEXT':
                if (cmd.payload?.text) {
                    const updated = { ...settings, customMsg: cmd.payload.text };
                    setSettings(updated);
                    setTempSettings(updated);
                    localStorage.setItem('tv_settings', JSON.stringify(updated));
                    setDisplayMode('custom');
                }
                break;
            case 'SETTINGS_PATCH':
                // Live edit from the phone: deep-merge the patch into settings,
                // persist, and apply immediately (mirrors saveSettings).
                if (cmd.payload && typeof cmd.payload === 'object') {
                    const updated = mergeSettings(settings, cmd.payload);
                    setSettings(updated);
                    setTempSettings(updated);
                    localStorage.setItem('tv_settings', JSON.stringify(updated));
                    setTimeout(updateNextPrayer, 0);
                }
                break;
            case 'SET_CUSTOM_VAKTET': {
                // The phone converted a MyMosq CSV and sent the rows. Normalize
                // here as well: what arrives over the remote is untrusted, and
                // one bad row would crash the schedule (lib/customVaktet.js).
                const reply = (p) => sendToRemoteRef.current?.({ type: 'CUSTOM_VAKTET_RESULT', payload: p });
                let cv;
                try { cv = normalizeCustomVaktet(cmd.payload); }
                catch (e) { reply({ ok: false, error: e.message }); break; }
                if (!saveCustomVaktet(cv)) {
                    reply({ ok: false, error: 'TV-ja nuk e ruajti dot orarin (memoria e shfletuesit është plot ose e bllokuar).' });
                    break;
                }
                setCustomVaktet(cv);
                const updated = { ...settings, location: 'custom' };
                setSettings(updated);
                setTempSettings(updated);
                localStorage.setItem('tv_settings', JSON.stringify(updated));
                // settings may not change (re-upload while already 'custom'),
                // so the power-cut copy is not left to the settings effect.
                backupSettings();
                setTimeout(updateNextPrayer, 0);
                logEvent('Settings', 'Custom Schedule Upload');
                reply({ ok: true, ...summarizeCustomVaktet(cv), skipped: cv.skipped });
                break;
            }
            case 'CLEAR_CUSTOM_VAKTET': {
                clearCustomVaktet();
                setCustomVaktet(null);
                if (settings.location === 'custom') {
                    const updated = { ...settings, location: config.tvOptions.location };
                    setSettings(updated);
                    setTempSettings(updated);
                    localStorage.setItem('tv_settings', JSON.stringify(updated));
                    setTimeout(updateNextPrayer, 0);
                }
                backupSettings();
                sendToRemoteRef.current?.({ type: 'CUSTOM_VAKTET_RESULT', payload: { ok: true, cleared: true } });
                break;
            }
            case 'SETTINGS_RESET':
                // Phone tapped a per-section reset — reuse the TV's own logic so
                // defaults stay in one place. A re-broadcast keeps the phone synced.
                if (cmd.payload?.category === 'factory') resetToFactory();
                else if (cmd.payload?.category) resetCategory(cmd.payload.category);
                break;
            default: break;
        }
    };
    const stableHandleRemoteCommand = useCallback((cmd) => { remoteCommandRef.current?.(cmd); }, []);

    // Push the full current settings to a phone the moment it authenticates.
    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    const sendToRemoteRef = useRef(null);
    const stableHandleRemoteConnect = useCallback((send) => {
        sendToRemoteRef.current = send;
        send({ type: 'SETTINGS_SYNC', payload: settingsRef.current });
    }, []);
    const { remoteUrl, connected, remoteName, sendToRemote, rotateRoom } = useMosqueRemote({
        onCommand: stableHandleRemoteCommand,
        onConnect: stableHandleRemoteConnect,
    });

    // Every path that changes settings writes localStorage first, so one effect
    // on `settings` covers them all for the power-cut backup.
    useEffect(() => { backupSettings(); }, [settings]);

    // Keep the connected phone's mirror in sync with any TV-side settings change.
    useEffect(() => {
        if (connected) sendToRemote({ type: 'SETTINGS_SYNC', payload: settings });
    }, [settings, connected, sendToRemote]);

    // Keep the phone synced with live state (night dim, silence boost)
    useEffect(() => {
        if (connected) {
            sendToRemote({
                type: 'STATE_SYNC',
                payload: {
                    isNightDimmed,
                    silenceBoosted: silenceBoostUntil != null && Date.now() < silenceBoostUntil,
                    // Summary only — the rows stay on the TV.
                    customVaktet: customVaktetInfo
                }
            });
        }
    }, [isNightDimmed, silenceBoostUntil, customVaktetInfo, connected, sendToRemote]);

    // Initialize Google Analytics
    useEffect(() => {
        initGA();
        logPageView();
    }, []);

    // Optimized Scaling Logic to fit any screen
    useEffect(() => {
        const handleResize = () => {
            const targetWidth = 1920;
            const targetHeight = 1080;
            const widthScale = window.innerWidth / targetWidth;
            const heightScale = window.innerHeight / targetHeight;
            setScale(Math.min(widthScale, heightScale));
        };
        handleResize();
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Optimized Duration Calculator with Legacy Sanitizer
    const durations = useMemo(() => {
        const raw = settings.durations || config.tvOptions.durations;
        const toMs = (v) => {
            const num = Number(v) || 0;
            return num > 1000 ? num : num * 60000;
        };
        return {
            hadith: toMs(raw.hadith ?? config.tvOptions.durations.hadith),
            esmaul: toMs(raw.esmaul ?? config.tvOptions.durations.esmaul ?? 2),
            qr: toMs(raw.qr ?? config.tvOptions.durations.qr),
            notification: toMs(raw.notification ?? config.tvOptions.durations.notification),
            announcement: toMs(raw.announcement ?? config.tvOptions.durations.announcement)
        };
    }, [JSON.stringify(settings.durations)]); // Use stringified durations for stable dependency

    // saveToSafety is defined at module level above

    // --- DISPLAY CYCLE CONTROL: Robust Timer Management ---
    useEffect(() => {
        let timeoutId;
        let isMounted = true;

        const showHadith = () => {
            if (!isMounted) return;
            setDisplayMode('hadith');
            if (nextHadith) {
                setCurrentHadith(nextHadith);
                setNextHadith(null);
            }
            const duration = settings.customMsg ? Math.min(durations.hadith, 30000) : durations.hadith;
            timeoutId = setTimeout(showEsmaul, duration);
        };
        const showEsmaul = () => {
            if (!isMounted) return;
            setDisplayMode('esmaul');
            if (nextEsmaul) {
                setCurrentEsmaul(nextEsmaul);
                setNextEsmaul(null);
            }
            const duration = settings.customMsg ? Math.min(durations.esmaul, 30000) : durations.esmaul;
            if (settings.showQr !== false && durations.qr > 0) timeoutId = setTimeout(showQR, duration);
            else timeoutId = setTimeout(showMsgIfAny, duration);
        };
        const showQR = () => {
            if (!isMounted) return;
            setDisplayMode('qr');
            const duration = settings.customMsg ? Math.min(durations.qr, 15000) : durations.qr;
            timeoutId = setTimeout(showMsgIfAny, duration);
        };
        const showMsgIfAny = () => {
            if (!isMounted) return;
            const hasMsg = vaktiSot?.Festat || vaktiSot?.Shenime;
            if (hasMsg && durations.announcement > 0) {
                setDisplayMode('message');
                timeoutId = setTimeout(showCustomIfAny, durations.announcement);
            } else showCustomIfAny();
        };
        const showCustomIfAny = () => {
            if (!isMounted) return;
            if (settings.customMsg && durations.notification > 0) {
                setDisplayMode('custom');
                timeoutId = setTimeout(showHadith, durations.notification);
            } else showHadith();
        };
        showHadith();
        return () => { 
            isMounted = false;
            if (timeoutId) clearTimeout(timeoutId); 
        };
    }, [vaktiSot?.Date, settings.customMsg, settings.showQr, durations]);

    // Handle Keyboard & Remote Input (Memoized for stability)
    const handleKeyDown = useCallback((e) => {
        // Ignore hotkeys if user is typing in an input field
        const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
        if (isInput) return;

        const key = e.key.toLowerCase();
        // Opening settings: S, M, or Enter/OK on remote
        if (key === 's' || key === 'm' || key === 'enter' || key === 'select') {
            setShowSettings(true);
            logEvent("Settings", "Open_Hotkey", key);
        }
        if (key === 'r') window.location.reload();
    }, []);

    useEffect(() => {
        window.addEventListener('keydown', handleKeyDown, { passive: true });
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handleKeyDown]);

    const saveSettings = () => {
        setSettings(tempSettings);
        localStorage.setItem('tv_settings', JSON.stringify(tempSettings));
        setShowSettings(false);
        logEvent("Settings", "Save", tempSettings.appMode);
        // Explicitly trigger update to next prayer to catch logic changes immediately
        setTimeout(updateNextPrayer, 0);
    };

    // Auto-save: commit changes when modal closes
    const handleCloseSettings = () => {
        saveSettings();
    };

    const triggerConfirm = (title, message, action) => {
        setConfirmConfig({ title, message, action });
        setShowConfirm(true);
    };

    const resetCategory = (category) => {
        let newSettings = { ...settings };
        
        if (category === 'identity') {
            newSettings = {
                ...newSettings,
                name: config.tvOptions.name,
                address: config.tvOptions.address,
                imamName: config.tvOptions.imamName
            };
        } else if (category === 'display') {
            newSettings = {
                ...newSettings,
                appMode: config.tvOptions.appMode,
                showQr: config.tvOptions.showQr,
                qrUrl: config.tvOptions.qrUrl,
                showSilenceWarning: config.tvOptions.showSilenceWarning,
                showProhibitedTimes: config.tvOptions.showProhibitedTimes,
                showQuranRadio: config.tvOptions.showQuranRadio,
                keepaliveVideo: config.tvOptions.keepaliveVideo
            };
        } else if (category === 'durations') {
            newSettings = { ...newSettings, durations: config.tvOptions.durations };
        } else if (category === 'ramazan') {
            newSettings = { ...newSettings, ramazan: config.ramazan };
        } else if (category === 'location') {
            newSettings = { 
                ...newSettings, 
                location: config.tvOptions.location,
                manualDreka: config.tvOptions.manualDreka,
                manualXhuma1: config.tvOptions.manualXhuma1,
                manualXhuma2: config.tvOptions.manualXhuma2,
                xhuma2Active: config.tvOptions.xhuma2Active,
                durations: {
                    ...newSettings.durations,
                    sabahuOffset: config.tvOptions.durations.sabahuOffset
                },
                iqamah: { ...config.tvOptions.iqamah }
            };
        } else if (category === 'message') {
            newSettings = { ...newSettings, customMsg: "" };
        }
        setSettings(newSettings);
        setTempSettings(newSettings);
        localStorage.setItem('tv_settings', JSON.stringify(newSettings));
        setShowConfirm(false);
        setShowSettings(false);
    };

    const resetToFactory = () => {
        const defaults = {
            ...config.tvOptions,
            ramazan: { ...config.ramazan },
            durations: { ...config.tvOptions.durations },
            customMsg: "",
            showQr: config.tvOptions.showQr,
            showSilenceWarning: config.tvOptions.showSilenceWarning,
            showProhibitedTimes: config.tvOptions.showProhibitedTimes,
            appMode: config.tvOptions.appMode,
            iqamah: { ...config.tvOptions.iqamah }
        };
        // Factory means factory: the uploaded calendar goes too.
        clearCustomVaktet();
        setCustomVaktet(null);
        setSettings(defaults);
        setTempSettings(defaults);
        localStorage.setItem('tv_settings', JSON.stringify(defaults));
        setShowSettings(false);
        setShowConfirm(false);
        logEvent("Settings", "Factory Reset");
    };

    useEffect(() => {
        const refreshMin = settings.durations.hadithRefresh ?? config.tvOptions.durations.hadithRefresh;
        let isStillCurrent = true;
        
        const pickContent = () => {
            const select = () => {
                if (!isStillCurrent) return;
                
                const hadithPool = getHadithPool();
                if (hadithPool.length) {
                    const randomIdx = Math.floor(Math.random() * hadithPool.length);
                    const chosen = hadithPool[randomIdx];
                    if (!currentHadithRef.current) {
                        currentHadithRef.current = chosen;
                        setCurrentHadith(chosen);
                    } else {
                        setNextHadith(chosen);
                    }
                }
                
                if (esmaulData?.length) {
                    const randomIdx = Math.floor(Math.random() * (validEsmaulData.length || esmaulData.length));
                    const chosenE = validEsmaulData[randomIdx] || esmaulData[randomIdx];
                    
                    if (!currentEsmaulRef.current) {
                        currentEsmaulRef.current = chosenE;
                        setCurrentEsmaul(chosenE);
                    } else {
                        setNextEsmaul(chosenE);
                    }
                }
            };
            if ('requestIdleCallback' in window) window.requestIdleCallback(select);
            else setTimeout(select, 0);
        };
        pickContent();
        const interval = setInterval(() => { if (isStillCurrent) pickContent(); }, refreshMin * 60000);
        return () => { 
            isStillCurrent = false;
            clearInterval(interval);
        };
    }, [settings.durations.hadithRefresh]);

    // --- BURN-IN PROTECTION: Night dimming only (pixel shift is a CSS animation in index.css) ---
    useEffect(() => {
        const checkDim = () => {
            const now = new Date();
            const minTani = now.getHours() * 60 + now.getMinutes();

            // Night Dimming: dims 60 minutes after Jacia/Teravia until 10m before Sabahu
            let dimStart = 23 * 60;
            let dimEnd = 4 * 60;

            if (vaktiSot) {
                const isR = settings.ramazan?.active;
                const jaciaTime = (isR && settings.ramazan?.kohaTeravise && settings.ramazan?.kohaTeravise !== "00:00")
                    ? settings.ramazan.kohaTeravise
                    : vaktiSot.Jacia;
                if (jaciaTime) dimStart = neMinuta(jaciaTime) + 60;
                if (vaktiSot.Sabahu) dimEnd = neMinuta(vaktiSot.Sabahu) - 10;
            }

            // A manual remote override wins until cleared back to auto (null).
            if (nightDimOverride !== null) setIsNightDimmed(nightDimOverride);
            else setIsNightDimmed(minTani >= dimStart || minTani < dimEnd);
        };

        checkDim();
        const interval = setInterval(checkDim, 60000);
        return () => clearInterval(interval);
    }, [vaktiSot, settings, nightDimOverride]);

    // Live view for the reload checks below. Their timers outlive many renders,
    // and reading infoTani from a stale closure is how a reload could land a
    // few minutes before a prayer while the check believed it was 20+ away.
    const reloadGateRef = useRef({ infoTani, displayMode, showSettings });
    reloadGateRef.current = { infoTani, displayMode, showSettings };
    // allowOffline: only for a heap that is about to run out. Offline the page
    // comes back from the service worker's precache, so a reload is safe as long
    // as a worker controls the page; without one it would load the browser's
    // error page, which is why that case still waits for the network.
    const canReloadNow = useCallback((nearPrayerMin, allowOffline = false) => {
        const { infoTani: info, showSettings: open } = reloadGateRef.current;
        const isNearPrayer = info && info.mbetur < nearPrayerMin;
        const offlineOk = allowOffline && !!(navigator.serviceWorker && navigator.serviceWorker.controller);
        return !isNearPrayer && !info?.isSilenceMode && !open && (navigator.onLine || offlineOk);
    }, []);

    // --- MAINTENANCE & STABILITY: Smart Reload (only when it is needed) ---
    // A reload is not free on a TV: unloading the page drops the Screen Wake
    // Lock, and on Android TV, where nobody has touched the remote for days,
    // the screen-off timeout expired long ago, so the moment the lock goes the
    // TV may drop into its screensaver or switch off before the new page can
    // take the lock back. This used to reload blindly four times a day.
    //
    // Now, at each 6-hour boundary, it reloads only if there is a reason:
    // a new version has taken over the service worker (lib/swUpdate.js), or
    // the JS heap is past 75% of its limit (the leak this reload exists for),
    // or, on browsers that don't report memory, the page has run 24 hours.
    // Once a reason exists it retries every minute until the screen is idle
    // and away from a prayer. Offline it never reloads (navigator.onLine gate),
    // though the service worker would serve the page from its cache anyway.
    useEffect(() => {
        const startedAt = Date.now();
        const HEAP_LIMIT_SHARE = 0.75;
        const HEAP_CRITICAL_SHARE = 0.9;
        const NO_MEMORY_INFO_MAX_AGE_MS = 24 * 60 * 60 * 1000;
        const nextBoundary = () => {
            const d = new Date();
            d.setHours((Math.floor(d.getHours() / 6) + 1) * 6, Math.floor(Math.random() * 15), 0, 0);
            return d.getTime();
        };
        const needsFreshPage = () => {
            const mem = performance && performance.memory;
            if (mem && mem.jsHeapSizeLimit > 0) return mem.usedJSHeapSize / mem.jsHeapSizeLimit > HEAP_LIMIT_SHARE;
            return Date.now() - startedAt > NO_MEMORY_INFO_MAX_AGE_MS;
        };
        let due = nextBoundary();
        let wanted = false;
        // Past 90% the tab is close to being killed, and a killed tab lets the
        // TV fall asleep. That is checked every minute, not only at the 6-hour
        // boundary, and it may reload offline (see canReloadNow): a screen
        // whose wifi died weeks ago would otherwise never get a fresh heap.
        const heapCritical = () => {
            const mem = performance && performance.memory;
            return !!(mem && mem.jsHeapSizeLimit > 0 && mem.usedJSHeapSize / mem.jsHeapSizeLimit > HEAP_CRITICAL_SHARE);
        };
        const id = setInterval(() => {
            if (!wanted && Date.now() >= due) {
                wanted = needsFreshPage();
                due = nextBoundary();
            }
            const critical = heapCritical();
            if (!wanted && !critical && !isUpdateReady()) return;
            if (reloadGateRef.current.displayMode === 'hadith' && canReloadNow(20, critical)) {
                // Only the near-out-of-memory reload is worth a report; the
                // 6-hourly fresh page and an app update are routine.
                if (critical) reportAndReload('memorie_kritike');
                else window.location.reload();
            }
        }, 60000);
        return () => clearInterval(id);
    }, [canReloadNow]);

    // --- RECOVERY & STABILITY: Performance Monitoring (Self-Healing) ---
    // If the TV's performance drops significantly for 15s, it triggers a safe reload
    useEffect(() => {
        let lastTime = performance.now();
        let frames = 0;
        let warningTicks = 0;
        let pTimer;

        const monitor = (time) => {
            frames++;
            if (time >= lastTime + 1000) {
                const fps = Math.round((frames * 1000) / (time - lastTime));
                if (fps < 25 && !reloadGateRef.current.showSettings && document.visibilityState === 'visible') { // If bogged down below 25FPS
                    warningTicks++;
                    if (warningTicks > 15 && canReloadNow(12)) reportAndReload('ngecje_fps', { fps, lag_seconds: warningTicks }); // 15 consecutive seconds of lag
                } else { warningTicks = 0; }
                frames = 0;
                lastTime = time;
            }
            pTimer = requestAnimationFrame(monitor);
        };
        pTimer = requestAnimationFrame(monitor);
        return () => cancelAnimationFrame(pTimer);
    }, [canReloadNow]);

    // Compute the active prayer dataset based on location
    // 'custom' without an uploaded calendar (cleared, or a profile/patch that
    // says 'custom' on a screen that never got one) falls back to Kosovo.
    const vaktet = useMemo(() => {
        if (settings.location === 'custom' && customVaktet) return customVaktet.rows;
        if (settings.location === 'al') return vaktetAL;
        if (settings.location === 'mk') return vaktetMK;
        return vaktetKS;
    }, [settings.location, customVaktet]);

    useEffect(() => {
        if (!Array.isArray(vaktet) || vaktet.length === 0) return;
        const perditeso = () => {
            const sot = new Date();
            const dite = sot.getDate();
            const muajiSot = sot.toLocaleString("en", { month: "short" });
            const gjej = (dd) => vaktet.find((v) => {
                const [d, m] = v.Date.split("-");
                return Number(d) === dd && m === muajiSot;
            });
            // The bundled calendars have no 29 Feb, and a missing day used to
            // fall through to vaktet[0] — 1 January's times on a leap day.
            // 28 Feb is a minute off; 1 January is hours off.
            const rreshti = gjej(dite)
                ?? (dite === 29 && muajiSot === 'Feb' ? gjej(28) : undefined)
                ?? vaktet[0];

            // Update state ONLY if data has actually changed (prevents unnecessary re-renders)
            setVaktiSot(prev => {
                // Every time is compared: a newly uploaded calendar can share
                // today's Sabahu with the old one and differ everywhere else.
                const isSame = prev &&
                    prev.Date === rreshti.Date &&
                    prev.Imsaku === rreshti.Imsaku &&
                    prev.Sabahu === rreshti.Sabahu &&
                    prev.Lindja === rreshti.Lindja &&
                    prev.Dreka === rreshti.Dreka &&
                    prev.Ikindia === rreshti.Ikindia &&
                    prev.Akshami === rreshti.Akshami &&
                    prev.Jacia === rreshti.Jacia &&
                    prev.Festat === rreshti.Festat &&
                    prev.Shenime === rreshti.Shenime;
                
                if (!isSame) saveToSafety('vaktiSot', rreshti);
                return isSame ? prev : rreshti;
            });
        };
        perditeso();
        const interval = setInterval(perditeso, 10 * 60000); // 10 minutes is enough to check for date transitions
        return () => clearInterval(interval);
    }, [vaktet]);

    const xhemati = useCallback((name) => {
        if (!vaktiSot) return null;
        if (settings.appMode === 'home') return vaktiSot[name] || null;

        const isR = settings.ramazan?.active;
        if (name === "Sabahu") {
            if (isR) return vaktiSot.Sabahu;
            if (vaktiSot.Lindja) {
                const [h, m] = vaktiSot.Lindja.split(":").map(Number);
                const total = h * 60 + m - (settings.durations?.sabahuOffset || 35);
                const o = Math.floor(total / 60);
                const min = ((total % 60) + 60) % 60;
                return `${String(o).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
            }
        }
        if (name === "Dreka" && vaktiSot?.Dreka) {
            if (settings.manualDreka && settings.manualDreka !== "00:00") return settings.manualDreka;
            const [h] = vaktiSot.Dreka.split(":").map(Number);
            return h < 12 ? "11:55" : "12:55";
        }
        if (name === "Xhuma1") return (settings.manualXhuma1 && settings.manualXhuma1 !== "00:00") ? settings.manualXhuma1 : xhemati("Dreka");
        if (name === "Xhuma2") return settings.manualXhuma2 === "00:00" ? null : settings.manualXhuma2;
        if (name === "Jacia" && vaktiSot?.Jacia) {
            if (isR && settings.ramazan?.kohaTeravise && settings.ramazan?.kohaTeravise !== "00:00") return settings.ramazan.kohaTeravise;
            return vaktiSot.Jacia;
        }
        if (name === "NamazNate") {
            return (isR && settings.appMode !== 'home' && settings.ramazan?.namazNate?.active) ? (settings.ramazan?.namazNate?.koha || "00:30") : null;
        }
        return vaktiSot?.[name] ?? null;
    // The whole row, not its Date: a calendar switched on the same day (Kosovo →
    // Albania, or an upload from the phone) keeps the Date and changes the times,
    // and keyed on Date this kept showing the old times until midnight.
    // setVaktiSot keeps the same object when nothing changed, so this is no busier.
    }, [vaktiSot, settings.manualDreka, settings.manualXhuma1, settings.manualXhuma2, settings.ramazan?.active, settings.ramazan?.kohaTeravise, settings.ramazan?.namazNate?.active, settings.ramazan?.namazNate?.koha, settings.appMode, settings.durations?.sabahuOffset]);

    const updateNextPrayer = useCallback(() => {
        // Optimization: Don't run expensive calculations if page is hidden
        if (document.visibilityState === 'hidden' || !vaktiSot || !vaktet.length) return;

        const now = new Date();
        const nowMin = now.getHours() * 60 + now.getMinutes();
        const isR = settings.ramazan?.active;
        const isHome = settings.appMode === 'home';
        const isFriday = now.getDay() === 5;

        const labelCtx = { isR, isHome, isFriday };
        
        const moments = [];
        let prayerKeys = isR ? ["Imsaku", "Sabahu", "Dreka", "Ikindia", "Akshami", "Jacia"] : ["Sabahu", "Dreka", "Ikindia", "Akshami", "Jacia"];

        if (isR && !isHome && settings.ramazan?.namazNate?.active) {
            prayerKeys.unshift("NamazNate");
        }

        if (isFriday && !isHome) {
            prayerKeys = prayerKeys.filter(k => k !== "Dreka");
            const sabIdx = prayerKeys.indexOf("Sabahu");
            prayerKeys.splice(sabIdx + 1, 0, "Xhuma1");
            if (settings.xhuma2Active) {
                prayerKeys.splice(sabIdx + 2, 0, "Xhuma2");
            }
        }

        prayerKeys.forEach(n => {
            const xh = xhemati(n);
            if (!xh) return;

            const isManualOrRamazanJacia = (n === "Jacia" && isR && !isHome && settings.ramazan?.kohaTeravise && settings.ramazan?.kohaTeravise !== "00:00");
            const isModifiedDreka = (n === "Dreka" && !isHome);
            const isSpecial = n === "Xhuma1" || n === "Xhuma2" || n === "NamazNate" || isManualOrRamazanJacia || isModifiedDreka;

            if (vaktiSot[n] && !isSpecial) moments.push({ id: n, kohe: vaktiSot[n], isXh: false });
            moments.push({ id: n, kohe: xh, isXh: true });
        });

        // Filter out duplicates (if JSON time and Xhemat time are identical)
        const uniqueMoments = moments.filter((m, i, self) => 
            i === self.findIndex(t => t.id === m.id && t.kohe === m.kohe)
        );

        let nextIdx = uniqueMoments.findIndex(m => neMinuta(m.kohe) > nowMin);
        let nextInfo;

        if (nextIdx === -1) {
            const tomIdx = vaktet.findIndex(v => v.Date === vaktiSot.Date) + 1;
            const tomorrowRow = vaktet[tomIdx] || vaktet[0];
            const hasNN = isR && settings.ramazan?.namazNate?.active && !isHome;
            const tomId = hasNN ? "NamazNate" : (isR ? "Imsaku" : "Sabahu");
            
            // Calculate tomorrow's start time
            let tomK;
            if (hasNN) tomK = settings.ramazan.namazNate.koha || "00:30";
            else if (isR) tomK = tomorrowRow.Imsaku;
            else {
                const [h, m] = tomorrowRow.Lindja.split(":").map(Number);
                const total = h * 60 + m - (settings.durations?.sabahuOffset || 35);
                tomK = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(((total % 60) + 60) % 60).padStart(2, "0")}`;
            }

            // Last moment of the day has already passed. `tani` must keep its
            // `kohe`, otherwise the post-prayer silence window below can never
            // fire (diffT falls back to 999) and the "fikni telefonat" notice
            // never shows after the day's final prayer.
            const lastMoment = uniqueMoments.reduce(
                (a, b) => (a && neMinuta(a.kohe) >= neMinuta(b.kohe) ? a : b),
                null
            );
            const taniId = lastMoment?.id || "Jacia";

            nextInfo = {
                tani: { id: taniId, label: getPrayerLabel(taniId, labelCtx), kohe: lastMoment?.kohe },
                ardhshëm: { id: tomId, label: getPrayerLabel(tomId, labelCtx), kohe: tomK, isXh: true },
                mbetur: (24 * 60 - nowMin) + neMinuta(tomK)
            };
        } else {
            const currentMoment = nextIdx === 0 ? uniqueMoments[uniqueMoments.length - 1] : uniqueMoments[nextIdx - 1];
            let tani = { ...currentMoment, label: getPrayerLabel(currentMoment.id, labelCtx) };
            
            if (tani.id === "Sabahu" && vaktiSot.Lindja && nowMin >= neMinuta(vaktiSot.Lindja)) {
                tani = { id: "Lindja", label: "Lindja e Diellit", kohe: vaktiSot.Lindja };
            }

            nextInfo = {
                tani: tani,
                ardhshëm: { ...uniqueMoments[nextIdx], label: getPrayerLabel(uniqueMoments[nextIdx].id, labelCtx) },
                mbetur: neMinuta(uniqueMoments[nextIdx].kohe) - nowMin
            };
        }

        setInfoTani(prev => {
            const diffA = nextInfo.mbetur;
            // "Lindja" (sunrise) is a display-only substitution for Sabahu once the
            // sun is up (see the tani swap above) — it is not itself a prayer, so it
            // must never re-open the post-prayer silence window. Without this guard,
            // the swapped `kohe` fed straight into diffT and "FIKNI TELEFONAT / KOHA
            // E NAMAZIT" would falsely reappear for silenceRegular minutes after
            // every sunrise.
            const diffT = (nextInfo.tani?.kohe && nextInfo.tani.id !== "Lindja") ? nowMin - neMinuta(nextInfo.tani.kohe) : 999;
            // Remote "silence +10 min" boost forces silence mode on until it expires.
            const boosted = silenceBoostUntil != null && Date.now() < silenceBoostUntil;
            // On Friday in mosque mode, "Dreka" is never the active prayer id —
            // it's always replaced by "Xhuma1"/"Xhuma2" (see prayerKeys above).
            const isXhuma = nextInfo.tani?.id === "Xhuma1" || nextInfo.tani?.id === "Xhuma2";
            const silenceRegular = Number(settings.durations?.silenceRegular) || 10;
            const silenceXhuma = Number(settings.durations?.silenceXhuma) || 30;
            const postSilenceLimit = isXhuma ? silenceXhuma : silenceRegular;
            const isSilenceMode = boosted || (diffA <= 5 && diffA >= 0) || (diffT >= 0 && diffT <= postSilenceLimit);
            // isSilenceMode drives the badge/glow for the whole configured window
            // (up to 30 min after Xhuma). But ActivityBox uses isSilenceTakeover
            // to decide whether to blank out the Hadith/Ajet in favor of the
            // "silence your phone" screen — capping that to a short window keeps
            // the Xhuma-tagged hadith visible to the people actually arriving for
            // Friday prayer, instead of it being hidden behind the reminder for
            // the entire extended silenceXhuma period.
            const SILENCE_TAKEOVER_CAP_MIN = 5;
            const isSilenceTakeover = boosted || (diffA <= 5 && diffA >= 0) || (diffT >= 0 && diffT <= Math.min(postSilenceLimit, SILENCE_TAKEOVER_CAP_MIN));

            // The sunset window overlaps the tail of the pre-Akshami silence window
            // by design (both end at Akshami) — silence takes priority there since
            // the call to prayer is imminent, so this is consulted only when
            // isSilenceMode is false (see isProhibitedFocus in the render below).
            const activeProhibited = getProhibitedWindows(vaktiSot).find(w => nowMin >= w.start && nowMin < w.end);

            if (prev && prev.mbetur === nextInfo.mbetur && prev.isSilenceMode === isSilenceMode && prev.isSilenceTakeover === isSilenceTakeover && prev.isSilenceBoosted === boosted && prev.ardhshëm?.id === nextInfo.ardhshëm?.id && prev.prohibitedId === (activeProhibited?.id ?? null)) {
                return prev;
            }
            return { ...nextInfo, isSilenceMode, isSilenceTakeover, isSilenceBoosted: boosted, nowMin, prohibitedLabel: activeProhibited?.label ?? null, prohibitedId: activeProhibited?.id ?? null };
        });
    }, [vaktiSot, vaktet, settings.appMode, settings.ramazan, settings.xhuma2Active, settings.durations?.silenceRegular, settings.durations?.silenceXhuma, xhemati, silenceBoostUntil]);

    // Sync currentHadith state into ref so refresh timer can check it without being a dep
    useEffect(() => { currentHadithRef.current = currentHadith; }, [currentHadith]);
    useEffect(() => { currentEsmaulRef.current = currentEsmaul; }, [currentEsmaul]);

    useEffect(() => {
        updateNextPrayer();
        const interval = setInterval(updateNextPrayer, 10000);
        return () => clearInterval(interval);
    }, [updateNextPrayer]);

    const listaNamazeve = useMemo(() => {
        const isR = settings.ramazan?.active;
        const isHome = settings.appMode === 'home';
        const labelCtx = { isR, isHome, isFriday: new Date().getDay() === 5 };

        let list = [
            { id: "Sabahu", label: getPrayerLabel("Sabahu", labelCtx) },
            { id: "Dreka", label: getPrayerLabel("Dreka", labelCtx) },
            { id: "Ikindia", label: getPrayerLabel("Ikindia", labelCtx) },
            { id: "Akshami", label: getPrayerLabel("Akshami", labelCtx) },
            { id: "Jacia", label: getPrayerLabel("Jacia", labelCtx) },
        ];

        // On Friday in Mosque mode, Xhuma I replaces Dreka. Xhuma II is optional.
        if (labelCtx.isFriday && !isHome) {
            // Replace Dreka (index 1) with Xhuma 1
            list[1] = { id: "Xhuma1", label: getPrayerLabel("Xhuma1", labelCtx) };
            
            // If Xhuma 2 is ACTIVE, insert it right after
            if (settings.xhuma2Active) {
                list.splice(2, 0, { id: "Xhuma2", label: getPrayerLabel("Xhuma2", labelCtx) });
            }
        }

        if (isR) {
            list.unshift({ id: "Imsaku", label: getPrayerLabel("Imsaku", labelCtx) });
        }
        return list;
    }, [vaktiSot?.Date, settings.ramazan, settings.appMode, settings.xhuma2Active, settings.manualXhuma1, settings.manualXhuma2, settings.manualDreka]);


    if (!vaktiSot) return <div className="h-screen bg-black flex items-center justify-center text-white text-3xl font-bold animate-pulse">Duke ngarkuar...</div>;

    // During any prayer's silence window (people are actually in the room),
    // swap the layout: the silence reminder takes the next-prayer slot, the
    // next-prayer countdown moves down to replace the full prayer-times grid,
    // and the Hadith/Ajet panel keeps showing throughout instead of being
    // hidden behind the reminder. Outside a silence window, layout is normal.
    // Gated on showSilenceWarning like NextPrayer/ActivityBox: without it,
    // "Vërejtja e Heshtjes: Jo Aktiv" only hid the badge while this swap still
    // put "FIKNI TELEFONAT" on screen at every prayer. The phone's "Heshtje
    // (10 Min)" is an explicit request from the imam, so it shows regardless.
    const isSilenceFocus = (settings.showSilenceWarning !== false || !!infoTani?.isSilenceBoosted) && !!infoTani?.isSilenceMode;
    // Same top-left takeover as the silence notice, but for the sunrise/zenith/
    // sunset windows nafl prayer is forbidden in — only shown when no prayer is
    // imminent (silence always wins) and only in mosque mode, mirroring how
    // showSilenceWarning is scoped.
    const isProhibitedFocus = !isSilenceFocus && settings.appMode === 'mosque' && settings.showProhibitedTimes !== false && !!infoTani?.prohibitedLabel;
    const isFocusMode = isSilenceFocus || isProhibitedFocus;

    return (
        <>
        <div className="fixed top-0 left-0 w-full h-full bg-black z-[50] overflow-hidden">
            {/* Outside the scaled container: its fallback video has to span the real viewport */}
            <KeepAwake allowVideo={settings.keepaliveVideo === true} />
            <div className="tv-container bg-black text-white font-sans overflow-hidden flex flex-col p-1 select-none"
                style={{
                    width: '1920px',
                    height: '1080px',
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: `translate(-50%, -50%) scale(${Math.max(0.01, scale)})`,
                    transformOrigin: 'center center',
                    flexShrink: 0,
                    contain: 'layout style paint'
                }}>
                
                {/* Static CSS is in index.css */}

                {isNightDimmed && <div className="dimmed-overlay" style={{ opacity: 0.6 }} />}

                <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-15">
                    <div className="absolute -top-[20%] -left-[20%] w-[60%] h-[60%] rounded-full" style={{ background: 'radial-gradient(circle, rgba(16,185,129,0.15) 0%, transparent 70%)', willChange: 'transform' }} />
                    <div className="absolute -bottom-[20%] -right-[20%] w-[60%] h-[60%] rounded-full" style={{ background: 'radial-gradient(circle, rgba(16,185,129,0.15) 0%, transparent 70%)', willChange: 'transform' }} />
                </div>

                <ErrorBoundary fallback={<div className="h-20 bg-red-900/10 flex items-center justify-center text-zinc-500 uppercase font-black">Gabim në ngarkimin e Headerit</div>}>
                    <header className="mb-2 shrink-0 relative z-20">
                        {settings.appMode === 'mosque' ? (
                            <div className="flex justify-between items-center w-full px-10">
                                {/* Left Column: Location & Personnel */}
                                <div className="flex flex-col gap-0 flex-1 min-w-0">
                                    <p className="text-zinc-500 text-4xl font-black tracking-wider uppercase whitespace-nowrap overflow-visible">{settings.address}</p>
                                    <p className="text-zinc-600 text-2xl font-bold tracking-tight uppercase">
                                        Imami: <span className="text-zinc-400 font-black">{settings.imamName}</span>
                                    </p>

                                    <button
                                        onClick={() => {
                                            setShowSettings(true);
                                            logEvent("Settings", "Open_UIMosqueMode");
                                        }}
                                        className="flex items-center gap-4 px-8 py-3 w-fit rounded-[1.5rem] bg-white/5 hover:bg-emerald-500/10 border border-white/10 hover:border-emerald-500/30 transition-all duration-500 group mt-1 shadow-2xl backdrop-blur-xl -ml-2"
                                    >
                                        <HiCog className="text-4xl text-zinc-600 group-hover:text-emerald-400 group-hover:rotate-180 transition-all duration-700" />
                                        <span className="text-xl font-black uppercase tracking-[0.2em] text-zinc-500 group-hover:text-emerald-400">Konfiguro</span>
                                    </button>
                                </div>

                                {/* Center Column: Mosque Brand */}
                                <div className="flex-[2] flex justify-center px-0">
                                    <h1 className={`font-black text-emerald-500 tracking-tighter uppercase text-center leading-[0.8] whitespace-nowrap ${(settings.name || "").length > 20 ? 'text-5xl' : 'text-7xl'
                                        }`}>
                                        {settings.name}
                                    </h1>
                                </div>

                                {/* Right Column: Time & Calendar */}
                                <div className="flex-1 flex justify-end">
                                    <Clock />
                                </div>
                            </div>
                        ) : (
                            <div className="w-full relative px-10 py-6 flex justify-between items-start">
                                <div className="flex flex-col gap-4">
                                    <Clock mode="home_left" />
                                    <div className="flex items-center gap-4">
                                        <button
                                            onClick={() => {
                                                setShowSettings(true);
                                                logEvent("Settings", "Open_UIHomeMode");
                                            }}
                                            className="flex items-center gap-4 px-8 py-3 w-fit rounded-[1.5rem] bg-white/5 hover:bg-emerald-500/10 border border-white/10 hover:border-emerald-500/30 transition-all duration-500 group z-30 shadow-2xl backdrop-blur-xl"
                                        >
                                            <HiCog className="text-4xl text-zinc-600 group-hover:text-emerald-400 group-hover:rotate-180 transition-all duration-700" />
                                            <span className="text-xl font-black uppercase tracking-[0.2em] text-zinc-500 group-hover:text-emerald-400">Konfiguro</span>
                                        </button>

                                        {settings.showQuranRadio && <QuranRadio />}
                                    </div>
                                </div>
                                <Clock mode="home_right" />
                            </div>
                        )}
                    </header>
                </ErrorBoundary>

                <ErrorBoundary fallback={<div className="flex-1 bg-black/40 flex items-center justify-center text-zinc-500 font-black uppercase">Gabim në shfaqjen e vaktisë</div>}>
                    <main className="flex-1 flex flex-col gap-6 min-h-0" style={{ contain: 'layout style paint' }}>
                        <div className="flex-[1.4] grid grid-cols-2 gap-6 relative z-10 min-h-0">
                            {isSilenceFocus
                                ? <SilenceNotice />
                                : isProhibitedFocus
                                    ? <ProhibitedNotice label={infoTani.prohibitedLabel} />
                                    : <NextPrayer infoTani={infoTani} ne24hFn={ne24h} formatDallimFn={formatDallim} settings={settings} />}
                            <ActivityBox displayMode={displayMode} settings={settings} currentHadith={currentHadith} currentEsmaul={currentEsmaul} vaktiSot={vaktiSot} infoTani={infoTani} suppressTakeover={isFocusMode} isProhibitedFocus={isProhibitedFocus} />
                        </div>
                        {isFocusMode
                            ? (
                                <div className="flex-1 min-h-0 relative z-10">
                                    <NextPrayer compact infoTani={infoTani} ne24hFn={ne24h} formatDallimFn={formatDallim} settings={settings} />
                                </div>
                            )
                            : <PrayerGrid listaNamazeve={listaNamazeve} vaktiSot={vaktiSot} infoTani={infoTani} xhematiFn={xhemati} ne24hFn={ne24h} isRamazan={settings.ramazan?.active} settings={settings} />}
                    </main>
                </ErrorBoundary>



                <SettingsModal
                    show={showSettings}
                    onClose={handleCloseSettings}
                    activeTab={activeTab}
                    setActiveTab={setActiveTab}
                    tempSettings={tempSettings}
                    setTempSettings={setTempSettings}
                    saveSettings={saveSettings}
                    triggerConfirm={triggerConfirm}
                    resetCategory={resetCategory}
                    resetToFactory={resetToFactory}
                    remoteUrl={remoteUrl}
                    connected={connected}
                    remoteName={remoteName}
                    rotateRoom={rotateRoom}
                    customVaktetInfo={customVaktetInfo}
                />

                <ConfirmDialog
                    show={showConfirm}
                    config={confirmConfig}
                    onCancel={() => setShowConfirm(false)}
                />

                <Analytics />
            </div>
        </div>

        </>
    );
}
