// lib/mymosqConverter.js — a MyMosq CSV export → this screen's calendar rows.
//
// A mosque outside Kosovo, Albania and Skopje had no calendar here at all:
// the only way to show its own times was to convert the MyMosq export on the
// KohetENamazitWatchOS web converter and have someone edit a bundled JSON
// file. This runs the same conversion in the phone remote, so the imam picks
// the CSV on his phone and the TV receives finished rows.
//
// It is a copy, not shared code: the originals are
//   KohetENamazitWatchOS/web/src/pages/ConverterPage.jsx   (detectColumns, convertRows, …)
//   KohetENamazitWatchOS/kohetenamazitandorid/lib/services/mymosq_converter.dart
// and this follows the Dart one, which is the stricter of the two: it drops a
// UTF-8 BOM (Excel writes one, and it hides the "Date" header), it does not
// read past the end of a short row, and a bare number that is not an Excel
// serial is not a date (native Date parsing turned "5" into year 2001).
// Keep the three in step by hand.
//
// Pure: no React, no storage, no network. Throws MyMosqError with an Albanian
// message the remote shows as-is.

import vaktetKS from "../data/vaktet-e-namazit.json";

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Same patterns, same order as COL_PATTERNS in the web converter.
const COL_PATTERNS = {
    date: [/^date$/i, /^data$/i, /^datum$/i, /^dag$/i, /^tanggal$/i],
    imsak: [/fajr.*(begin|start|beg)/i, /imsak/i, /syfyr/i, /sahur/i, /suhoor/i, /pre.?dawn/i],
    fajr: [/^fajr$/i, /sabah/i, /subuh/i, /fajr.*(time|prayer|iqama)/i],
    sunrise: [/sunrise/i, /lindja/i, /shorouk/i, /shuruq/i, /ishr/i],
    dhuhr: [/dhuhr/i, /zuhr/i, /dreka/i, /midday/i, /noon/i],
    asr: [/^asr$/i, /ikindia/i, /afternoon/i],
    maghrib: [/maghrib/i, /akshami/i, /sunset/i, /iftar/i],
    isha: [/^isha$/i, /jacia/i, /night/i, /evening/i],
};

const HEADER_HINT = /fajr|imsak|sabah|date|data|sunrise/i;

// Festat/Shenime are the Kosovo calendar's, keyed by "1-Jan" — the web
// converter's referenceData.js holds the same thing.
const REFERENCE = {};
vaktetKS.forEach((v) => {
    if (v && v.Date) REFERENCE[v.Date] = { Festat: v.Festat || "", Shenime: v.Shenime || "" };
});

export class MyMosqError extends Error {}

/** DD.MM.YYYY, DD/MM/YYYY, an Excel serial, or ISO → Date (or null). */
export function parseDate(raw) {
    if (raw == null) return null;
    const s = String(raw).trim();
    if (!s) return null;

    const dmy = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
    if (dmy) {
        const d = +dmy[1], m = +dmy[2], y = +dmy[3];
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return new Date(y, m - 1, d);
    }

    if (/^-?\d+(\.\d+)?$/.test(s)) {
        const num = Number(s);
        // Excel serial; UTC so the day does not slide in a negative-offset zone.
        if (num > 20000 && num < 60000) {
            const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(num) * 86400000);
            return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
        }
        return null; // a bare number is not a date
    }

    // ISO "2026-01-31" only; old TV/phone engines parse anything else differently.
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) {
        const y = +iso[1], m = +iso[2], d = +iso[3];
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return new Date(y, m - 1, d);
    }
    return null;
}

/** "01.01.2026" → "1-Jan" */
export function toJsonDate(raw) {
    const d = parseDate(raw);
    if (!d) return null;
    return `${d.getDate()}-${MONTHS_EN[d.getMonth()]}`;
}

/** "05:21" → "5:21"; an Excel day fraction (0–1) → "H:MM". */
export function fmtTime(t) {
    if (t == null) return "";
    const s = String(t).trim();
    if (!s) return "";
    if (/^\d*\.?\d+$/.test(s)) {
        const num = Number(s);
        if (num < 1) {
            const total = Math.round(num * 24 * 60);
            return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
        }
    }
    const m = s.match(/^(\d+):(\d{2})/);
    if (m) return `${+m[1]}:${m[2]}`;
    return s;
}

export function addMinutes(time, mins) {
    const m = String(time || "").match(/^(\d+):(\d{2})/);
    if (!m) return time || "";
    const total = +m[1] * 60 + +m[2] + mins;
    return `${Math.floor(total / 60) % 24}:${String(total % 60).padStart(2, "0")}`;
}

export function detectColumns(headers) {
    const map = {};
    headers.forEach((h, idx) => {
        const key = String(h || "").trim();
        Object.keys(COL_PATTERNS).forEach((field) => {
            if (map[field] == null && COL_PATTERNS[field].some((p) => p.test(key))) map[field] = idx;
        });
    });
    return map;
}

export function convertRows(rows, colMap, reference = REFERENCE) {
    const result = [];
    rows.forEach((row) => {
        const get = (field) => {
            const idx = colMap[field];
            return idx != null && idx < row.length ? row[idx] : undefined;
        };
        const date = toJsonDate(get("date"));
        if (!date) return; // header-like or empty rows

        const imsak = fmtTime(get("imsak") != null ? get("imsak") : get("fajr"));
        const ref = reference[date];
        result.push({
            Date: date,
            Imsaku: imsak,
            // Sabahu is 20 minutes after Imsaku, as on the web and in the app.
            Sabahu: addMinutes(imsak, 20),
            Lindja: fmtTime(get("sunrise")),
            Dreka: fmtTime(get("dhuhr")),
            Ikindia: fmtTime(get("asr")),
            Akshami: fmtTime(get("maghrib")),
            Jacia: fmtTime(get("isha")),
            Festat: (ref && ref.Festat) || "",
            Shenime: (ref && ref.Shenime) || "",
        });
    });
    return result;
}

/** Strips "MyMosq", "Prayer times" and long numbers, then title-cases. */
export function cleanMosqueName(raw) {
    const clean = String(raw || "")
        .replace(/MyMosq/gi, "")
        .replace(/Prayer times/gi, "")
        .replace(/\d{4,}/g, "")
        .replace(/\s+/g, " ")
        .trim();
    if (!clean) return "";
    return clean.split(" ").map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w)).join(" ");
}

/** CSV text (+ optional file name) → { rows, mosqueName }. Throws MyMosqError. */
export function convertMyMosqCsv(text, fileName) {
    const lines = String(text || "")
        .replace(/\uFEFF/g, "")
        .split(/\r?\n/)
        .filter((l) => l.trim() !== "");
    if (lines.length < 2) throw new MyMosqError("Skedari nuk ka të dhëna të mjaftueshme.");

    const firstLine = lines[0];
    // From the first line that has a delimiter at all. The web and Dart copies
    // look at line 0 only, so a name line ("Xhamia X") on top of a ';' file
    // picks ',' and every row stays one cell — "no date column".
    const delimLine = lines.slice(0, 10).find((l) => l.indexOf(";") >= 0 || l.indexOf(",") >= 0) || firstLine;
    const delimiter = delimLine.indexOf(";") >= 0 ? ";" : ",";

    let rawName = "";
    if (firstLine.indexOf(";") < 0 && firstLine.indexOf(",") < 0 && firstLine.trim().length > 3) {
        rawName = firstLine;
    } else if (fileName) {
        const base = String(fileName).split(/[\\/]/).pop();
        rawName = base.split(".")[0].replace(/_/g, " ").replace(/-/g, " ");
    }

    const data = lines.map((l) => l.split(delimiter).map((c) => c.trim().replace(/^["']|["']$/g, "").trim()));

    let headerIdx = 0;
    for (let i = 0; i < data.length && i < 10; i++) {
        if (data[i].some((c) => HEADER_HINT.test(c))) { headerIdx = i; break; }
    }

    const colMap = detectColumns(data[headerIdx]);
    if (colMap.date == null) {
        throw new MyMosqError('Nuk u gjet kolona e datës. Sigurohuni që skedari ka header "Date".');
    }

    const rows = convertRows(data.slice(headerIdx + 1), colMap);
    if (!rows.length) {
        throw new MyMosqError("S'u konvertua asnjë rresht. Kontrolloni formatin e datës (duhet DD.MM.YYYY).");
    }
    return { rows, mosqueName: cleanMosqueName(rawName) };
}
