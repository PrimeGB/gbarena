"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { HeroPromoKind } from "../../lib/heroSlides";
import { DISCORD_URL } from "../../lib/social";
import CreatorAwardArt from "../awards/CreatorAwardArt";
import styles from "./HeroPromo.module.css";

const DISCORD_SVG = (
  <svg viewBox="0 0 64 64"><path d="M50.6 14.7a48 48 0 0 0-11.8-3.6l-1.5 3.1a44 44 0 0 0-10.6 0l-1.5-3.1a48 48 0 0 0-11.8 3.6C6 25.8 4 36.6 5 47.2a48 48 0 0 0 14.5 7.3l3.1-5.1a31 31 0 0 1-4.9-2.4l1.2-.9c9.4 4.4 19.7 4.4 29 0l1.2.9a31 31 0 0 1-4.9 2.4l3.1 5.1A48 48 0 0 0 57 47.2c1.2-12.3-2-23-6.4-32.5ZM23.8 39.4c-2.8 0-5.1-2.5-5.1-5.5s2.3-5.5 5.1-5.5 5.1 2.5 5.1 5.5-2.3 5.5-5.1 5.5Zm16.4 0c-2.8 0-5.1-2.5-5.1-5.5s2.3-5.5 5.1-5.5 5.1 2.5 5.1 5.5-2.3 5.5-5.1 5.5Z" /></svg>
);

const CROWN_SVG = (
  <svg viewBox="0 0 120 120" fill="#fff3d8"><path d="M18 44 38 60 60 30 82 60 102 44 94 86H26Z" /><rect x="26" y="90" width="68" height="10" rx="3" opacity=".85" /><circle cx="18" cy="38" r="6" /><circle cx="60" cy="22" r="7" /><circle cx="102" cy="38" r="6" /><path d="M60 52l5.3 10.7L77 64.4l-8.5 8.3 2 11.8L60 79l-10.5 5.5 2-11.8L43 64.4l11.7-1.7Z" fill="#8a2a12" /></svg>
);

type PromoConfig = {
  tag: string;
  heading: ReactNode;
  body: string;
  ctaLabel: string;
  href: string;
  external?: boolean;
  bottom: string;
  signalOne?: string;
  signalTwo?: string;
  emblem?: ReactNode;
};

const PROMOS: Record<HeroPromoKind, PromoConfig> = {
  discord: {
    tag: "GameBattles community",
    heading: <>Find your<br /><em>people.</em></>,
    body: "Join the GameBattles Discord for updates, new friends, teammates and everything happening in the community.",
    ctaLabel: "Join our Discord",
    href: DISCORD_URL,
    external: true,
    bottom: "Your community is waiting.",
    signalOne: "Meet players",
    signalTwo: "Find teammates",
    emblem: DISCORD_SVG,
  },
  invite: {
    tag: "Bring your friends",
    heading: <>Bring your people.<br /><em>Earn recognition.</em></>,
    body: "Share your invite link and bring your friends to GameBattles. As the community grows, work toward exclusive profile awards.",
    ctaLabel: "Get your invite link",
    href: "/profile/awards#invite-rewards",
    bottom: "Play together. Grow together.",
    signalOne: "Bring your crew",
    signalTwo: "Earn profile awards",
    emblem: CROWN_SVG,
  },
  challenges: {
    tag: "Fresh every week",
    heading: <>Take the<br /><em>challenge.</em></>,
    body: "New challenges drop all the time. Complete them to earn exclusive trophies for your profile.",
    ctaLabel: "View the weekly challenges",
    href: "/challenges",
    bottom: "Rise to the challenge.",
  },
  tournaments: {
    tag: "Prove yourself",
    heading: <>Become a<br /><em>champion.</em></>,
    body: "Fight through the bracket, earn the title and leave your name on GameBattles. The championship is yours to win.",
    ctaLabel: "Join a tournament",
    href: "/tournaments",
    bottom: "Win the bracket. Take the crown.",
    signalOne: "Brackets forming now",
    signalTwo: "Claim the title",
  },
  ambassadors: {
    tag: "Creator program",
    heading: <>Become an<br /><em>ambassador.</em></>,
    body: "Lead your community, earn credits for qualified recruits and unlock recognition that sets you apart.",
    ctaLabel: "Explore program",
    href: "/ambassadors",
    bottom: "Represent GameBattles.",
    signalOne: "Gold profile status",
    signalTwo: "Events in your name",
    emblem: <CreatorAwardArt name="GB Ambassador" />,
  },
  building: {
    tag: "Always improving",
    heading: <>Built in<br /><em>the open.</em></>,
    body: "GameBattles evolves every week, so expect new features and refinements. Your rank and every XP you earn are permanent - they stay with you.",
    ctaLabel: "See the player ranks",
    href: "/ranks",
    bottom: "Getting better every week.",
  },
};

const MISSIONS = [
  { text: "Win 3 ladder matches", state: "done" },
  { text: "Add 2 new friends", state: "done" },
  { text: "Complete today's daily", state: "open" },
];

export default function HeroPromo({ kind, onFocusChange }: {
  kind: HeroPromoKind;
  onFocusChange: (focused: boolean) => void;
}) {
  const [progressKey, setProgressKey] = useState(0);
  const promo = PROMOS[kind];

  const cta = promo.external ? (
    <a className={styles.cta} href={promo.href} target="_blank" rel="noopener noreferrer">
      {promo.ctaLabel} <span aria-hidden="true">→</span>
    </a>
  ) : (
    <Link className={styles.cta} href={promo.href}>
      {promo.ctaLabel} <span aria-hidden="true">→</span>
    </Link>
  );

  return (
    <div
      className={`${styles.scene} ${styles[kind]}`}
      onFocus={() => onFocusChange(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          onFocusChange(false);
          setProgressKey((value) => value + 1);
        }
      }}
    >
      <div className={styles.grid} aria-hidden="true" />
      <div className={styles.orb} aria-hidden="true" />

      <div className={styles.copy}>
        <div className={styles.tag}>{promo.tag}</div>
        <h2>{promo.heading}</h2>
        <p>{promo.body}</p>
        {kind === "ambassadors" && (
          <div className={styles.ambassadorPerks}>
            <span>Gold profile</span><span>Exclusive award</span><span>Recruit credits</span>
          </div>
        )}
        {cta}
      </div>

      {kind === "challenges" ? (
        <div className={styles.missions} aria-hidden="true">
          <div className={styles.missionHead}>THIS WEEK&apos;S CHALLENGES</div>
          {MISSIONS.map((m) => (
            <div key={m.text} className={`${styles.mission} ${m.state === "done" ? styles.missionDone : ""}`}>
              <i>{m.state === "done" ? "✓" : ""}</i>
              <span>{m.text}</span>
            </div>
          ))}
          <div className={styles.missionReward}>🏆 Reward: profile trophy</div>
        </div>
      ) : kind === "building" ? (
        <div className={styles.roadmap} aria-hidden="true">
          <div className={styles.roadHead}>THE ROADMAP</div>
          <div className={`${styles.road} ${styles.roadDone}`}><i>✓</i><span>Ladders, ranks &amp; XP</span><em>LIVE</em></div>
          <div className={`${styles.road} ${styles.roadDone}`}><i>✓</i><span>Ambassador program</span><em>LIVE</em></div>
          <div className={styles.road}><i>⟳</i><span>More games &amp; events</span><em>SOON</em></div>
          <div className={styles.roadKeep}>🔒 Your rank &amp; XP are never reset</div>
        </div>
      ) : promo.emblem ? (
        <div className={styles.visual} aria-hidden="true">
          <div className={styles.halo} />
          <div className={styles.emblem}>{promo.emblem}</div>
          {promo.signalOne && <span className={`${styles.signal} ${styles.one}`}><i />{promo.signalOne}</span>}
          {promo.signalTwo && <span className={`${styles.signal} ${styles.two}`}><i />{promo.signalTwo}</span>}
        </div>
      ) : null}

      <div className={styles.bottom}><span>{promo.bottom}</span></div>
      <div key={progressKey} className={styles.progress} aria-hidden="true" />
    </div>
  );
}
