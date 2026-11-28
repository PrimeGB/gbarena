"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import styles from "./MobileBottomNav.module.css";

const links = [
  { label: "Home", href: "/home", icon: "home" },
  { label: "Ladders", href: "/ladders", icon: "ladder" },
  { label: "Compete", href: "/matches/finder", icon: "search" },
  { label: "Ranks", href: "/ranks", icon: "rank" },
  { label: "Profile", href: "/profile", icon: "profile" },
] as const;

type IconName = (typeof links)[number]["icon"];

function isActive(pathname: string, href: string) {
  if (href === "/home") return pathname === "/" || pathname === "/home";
  if (href === "/ladders") {
    return ["/ladders", "/players", "/champions", "/seasons"].some(
      (path) => pathname === path || pathname.startsWith(`${path}/`)
    );
  }
  if (href === "/matches/finder") {
    return ["/matches", "/teams", "/team-hub"].some(
      (path) => pathname === path || pathname.startsWith(`${path}/`)
    );
  }
  if (href === "/ranks") {
    return pathname === "/ranks" || pathname.startsWith("/ranks/");
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function Icon({ name }: { name: IconName }) {
  const common = {
    fill: "none",
    stroke: "currentColor",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    strokeWidth: 1.8,
  };

  switch (name) {
    case "home":
      return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><path d="m3.5 10 8.5-7 8.5 7" /><path d="M5.5 9v11h13V9M9.5 20v-6h5v6" /></svg>;
    case "ladder":
      return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><path d="M6 3v18M18 3v18M6 7h12M6 12h12M6 17h12" /></svg>;
    case "search":
      return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5M8 10.8h5.6M10.8 8v5.6" /></svg>;
    case "rank":
      return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" /><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" /></svg>;
    case "profile":
      return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><circle cx="12" cy="8" r="3.5" /><path d="M4.5 21a7.5 7.5 0 0 1 15 0" /></svg>;
  }
}

export default function MobileBottomNav() {
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function load(userId: string) {
      const { count } = await supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", userId)
        .eq("is_read", false)
        .eq("is_archived", false);
      if (active) setUnread(count || 0);
    }

    async function init() {
      const { data } = await supabase.auth.getUser();
      const userId = data.user?.id;
      if (!userId || !active) { setUnread(0); return; }
      await load(userId);
      channel = supabase
        .channel(`mobile-nav-unread-${userId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `recipient_id=eq.${userId}` }, () => load(userId))
        .subscribe();
    }

    void init();
    return () => {
      active = false;
      if (channel) void supabase.removeChannel(channel);
    };
  }, []);

  return (
    <nav className={styles.nav} aria-label="Main navigation">
      {links.map(({ label, href, icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            className={active ? `${styles.link} ${styles.active}` : styles.link}
            href={href}
            aria-current={active ? "page" : undefined}
          >
            <span className={styles.iconWrap}>
              <Icon name={icon} />
              {icon === "profile" && unread > 0 && (
                <span className={styles.badge} aria-label={`${unread} unread`}>{unread > 9 ? "9+" : unread}</span>
              )}
            </span>
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}