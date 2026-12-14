// Lightweight, privacy-conscious referral/source attribution.
//
// Captures campaign parameters (utm_source / utm_medium / utm_campaign,
// or ref) and the external referring host (hostname only - never the full
// URL, path, or query) so directory-driven registrations can be credited
// to their source. First touch wins: an existing stored attribution is
// never overwritten. No user ids, emails, IPs, or user agents are stored.
//
// This complements (does not replace) the ambassador referral_code flow
// in app/join/page.jsx and the gb_attribute_referral RPC.

export type ReferralAttribution = {
  source: string;
  medium: string | null;
  campaign: string | null;
  referrerHost: string | null;
  landingPath: string | null;
  ts: number;
};

export type ReferralEventType = "visit" | "discord_click" | "registration";

export const REFERRAL_STORAGE_KEY = "gb_referral_v1";
const MAX_TOKEN = 64;

type MinimalStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function sanitizeToken(value: unknown, max = MAX_TOKEN): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim().toLowerCase();
  if (!raw || raw.includes("@")) return null;
  const cleaned = raw
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
  return cleaned || null;
}

export function sanitizeHostname(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const host = value.trim().toLowerCase();
  if (!host || host.length > 128 || host.includes("@")) return null;
  if (!/^[a-z0-9.\-]+$/.test(host)) return null;
  const labels = host.split(".");
  if (labels.length < 1) return null;
  for (const label of labels) {
    if (!label || label.length > 63 || label.startsWith("-") || label.endsWith("-")) return null;
  }
  return host;
}

export function referrerHostOf(referrer: unknown): string | null {
  if (typeof referrer !== "string" || !referrer.trim()) return null;
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    if (!host || host === "gamebattles.app" || host.endsWith(".gamebattles.app")) return null;
    return sanitizeHostname(host);
  } catch {
    return null;
  }
}

function sanitizePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.split(/[?#]/)[0].trim();
  if (!path || path.length > 120 || !/^[a-z0-9/_.\-]+$/i.test(path)) return null;
  return path.startsWith("/") ? path : `/${path}`;
}

export function parseAttribution(
  params: { get(name: string): string | null },
  referrer?: string | null,
  landingPath?: string | null,
  now: number = Date.now(),
): ReferralAttribution | null {
  const referrerHost = referrerHostOf(referrer);
  const source =
    sanitizeToken(params.get("utm_source")) ??
    sanitizeToken(params.get("ref")) ??
    referrerHost;
  if (!source) return null;
  return {
    source,
    medium: sanitizeToken(params.get("utm_medium")),
    campaign: sanitizeToken(params.get("utm_campaign")),
    referrerHost,
    landingPath: sanitizePath(landingPath),
    ts: now,
  };
}

export function loadAttribution(storage: MinimalStorage): ReferralAttribution | null {
  try {
    const raw = storage.getItem(REFERRAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReferralAttribution>;
    const source = sanitizeToken(parsed.source);
    if (!source || typeof parsed.ts !== "number") return null;
    return {
      source,
      medium: sanitizeToken(parsed.medium),
      campaign: sanitizeToken(parsed.campaign),
      referrerHost: sanitizeHostname(parsed.referrerHost),
      landingPath: sanitizePath(parsed.landingPath),
      ts: parsed.ts,
    };
  } catch {
    return null;
  }
}

export function getStoredAttribution(storage: MinimalStorage = safeLocalStorage()): ReferralAttribution | null {
  return loadAttribution(storage);
}

export function captureAttribution(
  storage: MinimalStorage,
  params: { get(name: string): string | null },
  referrer?: string | null,
  landingPath?: string | null,
  now: number = Date.now(),
): { attribution: ReferralAttribution | null; isNew: boolean } {
  const existing = loadAttribution(storage);
  if (existing) return { attribution: existing, isNew: false };
  const parsed = parseAttribution(params, referrer, landingPath, now);
  if (parsed) {
    try {
      storage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify(parsed));
    } catch {
      // storage unavailable (private mode etc.) - attribution stays in-memory only
    }
    return { attribution: parsed, isNew: true };
  }
  return { attribution: null, isNew: false };
}

export function buildEventPayload(
  type: ReferralEventType,
  attribution: ReferralAttribution | null,
  landingPath?: string | null,
) {
  return {
    type,
    source: attribution?.source ?? null,
    medium: attribution?.medium ?? null,
    campaign: attribution?.campaign ?? null,
    referrerHost: attribution?.referrerHost ?? null,
    path: sanitizePath(landingPath ?? attribution?.landingPath ?? null),
  };
}

// Best-effort beacon to /api/referral/track. Never throws, never blocks UX.
export function sendReferralEvent(
  type: ReferralEventType,
  attribution: ReferralAttribution | null,
  landingPath?: string | null,
): void {
  try {
    if (typeof navigator === "undefined" || typeof window === "undefined") return;
    const payload = JSON.stringify(buildEventPayload(type, attribution, landingPath ?? window.location.pathname));
    const url = "/api/referral/track";
    if (typeof navigator.sendBeacon === "function") {
      const sent = navigator.sendBeacon(url, new Blob([payload], { type: "application/json" }));
      if (sent) return;
    }
    void fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // tracking must never break the page
  }
}

function safeLocalStorage(): MinimalStorage {
  return {
    getItem(key) {
      try {
        return typeof window === "undefined" ? null : window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        if (typeof window !== "undefined") window.localStorage.setItem(key, value);
      } catch {
        // ignore
      }
    },
  };
}
