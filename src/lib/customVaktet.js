// lib/customVaktet.js — the mosque's own calendar, uploaded from the phone.
//
// settings.location = 'custom' makes App.jsx read its rows from here instead
// of a bundled calendar. The rows live under their own localStorage key, not
// inside tv_settings: tv_settings is sent whole to the phone on every change
// (SETTINGS_SYNC) and copied into the power-cut backup on every keystroke, and
// ~70 KB of times riding along each time is waste. settingsBackup.js still
// lists this key, so a power cut that wipes localStorage does not drop the
// screen back to Kosovo's times.
//
// What arrives over the remote is untrusted, and a malformed row is not a
// cosmetic bug here: App.jsx splits every row's Date and parses every time,
// so one bad row would take the screen down in a mosque where nobody is
// watching. normalizeCustomVaktet() is therefore run on what the phone sends
// AND on what is read back from storage, and it returns complete rows:
//
//   - every day of the year, 29 Feb included, in calendar order. App.jsx
//     falls back to the FIRST row when today is missing — a CSV that lacks a
//     week would quietly show 1 January's times — and "tomorrow" is the next
//     row, so order matters too. A missing day takes the nearest earlier
//     day's times (they move a minute or two a day) and is counted, so the
//     phone can say how many were filled in.
//   - Festat/Shenime come from the bundled Kosovo calendar by Date, here on
//     the TV, so a phone cannot put arbitrary text on the screen through them.

import vaktetKS from "../data/vaktet-e-namazit.json";

export const CUSTOM_VAKTET_KEY = "tv_custom_vaktet";

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const TIME_FIELDS = ["Imsaku", "Lindja", "Dreka", "Ikindia", "Akshami", "Jacia"];
// Less than four weeks of real data is not a calendar, it is a mistake.
const MIN_REAL_DAYS = 28;
const MAX_ROWS = 800;
const MAX_NAME = 80;

const ALL_DATES = [];
MONTHS_EN.forEach((m, i) => {
    for (let d = 1; d <= DAYS_IN_MONTH[i]; d++) ALL_DATES.push(`${d}-${m}`);
});

const REFERENCE = {};
vaktetKS.forEach((v) => {
    if (v && v.Date) REFERENCE[v.Date] = { Festat: v.Festat || "", Shenime: v.Shenime || "" };
});

function normTime(t) {
    const m = String(t == null ? "" : t).trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = +m[1], min = +m[2];
    if (h > 23 || min > 59) return null;
    return `${h}:${m[2]}`;
}

function addMinutes(time, mins) {
    const m = time.match(/^(\d+):(\d{2})$/);
    const total = +m[1] * 60 + +m[2] + mins;
    return `${Math.floor(total / 60) % 24}:${String(total % 60).padStart(2, "0")}`;
}

function normDate(raw) {
    const m = String(raw == null ? "" : raw).trim().match(/^(\d{1,2})-([A-Za-z]{3})$/);
    if (!m) return null;
    const date = `${+m[1]}-${m[2].charAt(0).toUpperCase()}${m[2].slice(1).toLowerCase()}`;
    return ALL_DATES.indexOf(date) >= 0 ? date : null;
}

/**
 * { name, rows } (rows as the converter makes them) → { name, rows, realDays,
 * filledDays, savedAt }. Throws an Error with an Albanian message.
 */
export function normalizeCustomVaktet(input, savedAt) {
    if (!input || typeof input !== "object" || !Array.isArray(input.rows)) {
        throw new Error("Orari i dërguar nuk ka rreshta.");
    }
    if (input.rows.length > MAX_ROWS) throw new Error("Orari ka shumë rreshta.");

    const byDate = {};
    let skipped = 0;
    input.rows.forEach((r) => {
        if (!r || typeof r !== "object") { skipped++; return; }
        const date = normDate(r.Date);
        if (!date) { skipped++; return; }
        const row = { Date: date };
        for (let i = 0; i < TIME_FIELDS.length; i++) {
            const t = normTime(r[TIME_FIELDS[i]]);
            if (!t) { skipped++; return; }
            row[TIME_FIELDS[i]] = t;
        }
        row.Sabahu = normTime(r.Sabahu) || addMinutes(row.Imsaku, 20);
        if (!byDate[date]) byDate[date] = row; // first wins, like the converter
    });

    const realDays = Object.keys(byDate).length;
    if (realDays < MIN_REAL_DAYS) {
        throw new Error(
            realDays === 0
                ? "Asnjë rresht i vlefshëm: secila ditë duhet të ketë Imsakun, Lindjen, Drekën, Ikindinë, Akshamin dhe Jacinë."
                : `Vetëm ${realDays} ditë të vlefshme — duhen të paktën ${MIN_REAL_DAYS}.`
        );
    }

    // Fill each gap from the nearest earlier real day, wrapping round the year.
    const firstReal = ALL_DATES.findIndex((d) => byDate[d]);
    let last = null;
    for (let k = 0; k < ALL_DATES.length; k++) {
        const d = ALL_DATES[(firstReal + k) % ALL_DATES.length];
        if (byDate[d]) last = byDate[d];
        else byDate[d] = { ...last, Date: d, _filled: true };
    }

    let filledDays = 0;
    const rows = ALL_DATES.map((d) => {
        const src = byDate[d];
        // A non-leap-year export has no 29 Feb; filling it is expected, not a gap.
        if (src._filled && d !== "29-Feb") filledDays++;
        const ref = REFERENCE[d] || { Festat: "", Shenime: "" };
        return {
            Date: d,
            Imsaku: src.Imsaku,
            Sabahu: src.Sabahu,
            Lindja: src.Lindja,
            Dreka: src.Dreka,
            Ikindia: src.Ikindia,
            Akshami: src.Akshami,
            Jacia: src.Jacia,
            Festat: ref.Festat,
            Shenime: ref.Shenime,
        };
    });

    const name = String(input.name == null ? "" : input.name).replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
    return { name, rows, realDays, filledDays, skipped, savedAt: savedAt || Date.now() };
}

/** What the phone is told about the stored calendar (no rows). */
export function summarizeCustomVaktet(cv) {
    if (!cv) return null;
    return { name: cv.name, realDays: cv.realDays, filledDays: cv.filledDays, savedAt: cv.savedAt };
}

export function loadCustomVaktet() {
    try {
        const raw = localStorage.getItem(CUSTOM_VAKTET_KEY);
        if (!raw) return null;
        const p = JSON.parse(raw);
        const cv = normalizeCustomVaktet(p, p && p.savedAt);
        // Stored rows are already complete; keep the counts from the upload.
        if (typeof p.realDays === "number") cv.realDays = p.realDays;
        if (typeof p.filledDays === "number") cv.filledDays = p.filledDays;
        return cv;
    } catch (e) {
        return null; // corrupt or invalid: behave as if none was ever uploaded
    }
}

/** Stores a normalized calendar; false if localStorage refused it. */
export function saveCustomVaktet(cv) {
    try {
        const raw = JSON.stringify({
            name: cv.name, savedAt: cv.savedAt, realDays: cv.realDays, filledDays: cv.filledDays, rows: cv.rows,
        });
        localStorage.setItem(CUSTOM_VAKTET_KEY, raw);
        return localStorage.getItem(CUSTOM_VAKTET_KEY) === raw;
    } catch (e) {
        return false;
    }
}

export function clearCustomVaktet() {
    try { localStorage.removeItem(CUSTOM_VAKTET_KEY); } catch (e) { /* noop */ }
}
