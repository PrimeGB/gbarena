"use client";

import { useEffect } from "react";
import {
  captureAttribution,
  getStoredAttribution,
  sendReferralEvent,
} from "../../lib/referral";

// Invisible attribution capture: stores first-touch campaign source
// (utm_*/ref params or external referrer host) and records aggregate
// visit / Discord-click events. No personal data is collected.
export default function ReferralCapture() {
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const storage = window.localStorage;
      const { attribution, isNew } = captureAttribution(
        storage,
        params,
        document.referrer || null,
        window.location.pathname,
      );
      if (isNew && attribution?.source) {
        sendReferralEvent("visit", attribution, window.location.pathname);
      }

      const onClick = (event: MouseEvent) => {
        const target = event.target as Element | null;
        const anchor = target?.closest?.("a") as HTMLAnchorElement | null;
        const href = anchor?.href ?? "";
        if (href.includes("discord.gg/") || href.includes("discord.com/invite")) {
          sendReferralEvent(
            "discord_click",
            getStoredAttribution(storage) ?? attribution,
            window.location.pathname,
          );
        }
      };
      document.addEventListener("click", onClick, { capture: true });
      return () => document.removeEventListener("click", onClick, { capture: true });
    } catch {
      return undefined;
    }
  }, []);

  return null;
}
