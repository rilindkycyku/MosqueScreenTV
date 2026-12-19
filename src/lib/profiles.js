// lib/profiles.js — what picking a mosque from "Zgjidh nga lista" writes.
//
// Profiles in profiles.json are partial: each lists only what that mosque
// sets. They used to be applied as a patch over the current settings, so every
// key a profile left out kept whatever the PREVIOUS mosque had put there.
// Switching from Xhamia e Dushkajës to Xhamia e Dubravës kept Dushkaja's QR
// link (https://xhamiaedushkajes.org), and the same went for manual prayer
// times, iqamah, durations and the Ramadan setup.
//
// A profile describes a whole mosque, so it now starts from the factory
// defaults (config.json) for every mosque-specific key and lays the profile
// over them. Settings that belong to the screen rather than the mosque
// (customMsg, keepaliveVideo) are not touched. The TV panel and the phone
// remote both go through profilePatch(), so they cannot drift apart.

import config from "../data/config.json";
import profiles from "../data/profiles.json";

export const PROFILE_KEYS = [
    "name", "address", "imamName", "location",
    "manualDreka", "manualXhuma1", "manualXhuma2", "xhuma2Active",
    "appMode", "showQr", "qrUrl",
    "showSilenceWarning", "showProhibitedTimes", "showQuranRadio",
    "durations", "iqamah", "ramazan",
];

const isPlainObject = (v) => v != null && typeof v === "object" && !Array.isArray(v);

function merge(base, over) {
    if (!isPlainObject(base) || !isPlainObject(over)) return over === undefined ? base : over;
    const out = { ...base };
    Object.keys(over).forEach((k) => { out[k] = merge(base[k], over[k]); });
    return out;
}

// Full values for every mosque-specific key: default, then the profile.
export function profilePatch(profile) {
    const defaults = { ...config.tvOptions, ramazan: config.ramazan };
    const patch = {};
    PROFILE_KEYS.forEach((k) => {
        patch[k] = merge(defaults[k], profile ? profile[k] : undefined);
    });
    return patch;
}

// ─── Linked profile: updates to profiles.json reach the screen on their own ───
//
// Picking a profile used to be a one-off copy into tv_settings. When a
// mosque's entry in profiles.json changed (a new imam, a new iqamah, the
// Ramadan setup), the new build reached the TV, but its settings still held
// the old copy, and someone had to stand in front of every screen and pick
// the profile again.
//
// Now the pick also stores profileId and profileBase: the values the profile
// gave at that moment, as a JSON string (a string so the remote's deep merge
// replaces it instead of merging a stale copy into it). On every start,
// syncLinkedProfile() compares the profile as it is now with profileBase and
// does a three-way merge per key: a value the mosque never touched follows
// the profile; a value someone changed by hand on the TV or the phone stays.
// No fetch: a new profiles.json arrives with a new release, the service
// worker picks that up hourly and App.jsx reloads at a safe moment, and the
// sync runs on that start.

function deepEqual(a, b) {
    if (a === b) return true;
    if (isPlainObject(a) && isPlainObject(b)) {
        const ka = Object.keys(a), kb = Object.keys(b);
        if (ka.length !== kb.length) return false;
        return ka.every((k) => deepEqual(a[k], b[k]));
    }
    if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
    }
    return false;
}

// base = what the profile gave last time, cur = what the screen has now,
// next = what the profile gives today.
function merge3(base, cur, next) {
    if (deepEqual(cur, base)) return next;
    if (isPlainObject(base) && isPlainObject(cur) && isPlainObject(next)) {
        const out = { ...cur };
        Object.keys(next).forEach((k) => { out[k] = merge3(base[k], cur[k], next[k]); });
        return out;
    }
    return cur; // changed by hand: the hand wins
}

// Picking a profile: the full patch plus the link that keeps it up to date.
export function linkedProfilePatch(id) {
    const patch = profilePatch(profiles[id]);
    return { ...patch, profileId: id, profileBase: JSON.stringify(patch) };
}

// Returns the updated settings when the linked profile has changed since it
// was applied, otherwise null. A profile removed from profiles.json leaves
// the screen as it is.
export function syncLinkedProfile(settings) {
    const id = settings && settings.profileId;
    if (!id || !profiles[id]) return null;
    let base;
    try { base = JSON.parse(settings.profileBase); } catch (e) { base = null; }
    const next = profilePatch(profiles[id]);
    if (!isPlainObject(base)) {
        // A link without a readable base (hand-edited storage): change nothing,
        // take today's profile as the base so the next change merges from here.
        return { ...settings, profileBase: JSON.stringify(next) };
    }
    if (deepEqual(base, next)) return null;
    const out = { ...settings, profileBase: JSON.stringify(next) };
    PROFILE_KEYS.forEach((k) => { out[k] = merge3(base[k], settings[k], next[k]); });
    return out;
}
