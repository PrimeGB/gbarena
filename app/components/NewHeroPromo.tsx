"use client";

import Link from "next/link";
import { NEW_PROMOS, type NewPromoKind } from "../../lib/heroSlides";
import { featuredGameArtwork } from "../../lib/ladderCatalog";
import CreatorAwardArt from "../awards/CreatorAwardArt";
import styles from "./NewHeroPromo.module.css";

export default function NewHeroPromo({ kind, onFocusChange }: {
  kind: NewPromoKind;
  onFocusChange: (focused: boolean) => void;
}) {
  const promo = NEW_PROMOS[kind];
  return (
    <div
      className={`${styles.scene} ${styles[promo.category]} ${styles[kind] || ""}`}
      onFocus={() => onFocusChange(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onFocusChange(false);
      }}
    >
      {kind === "good-things" && <div className={styles.timeArt} aria-hidden="true" />}
      <div className={styles.copy}>
        <span className={styles.tag}>{promo.tag}</span>
        <h2>{promo.title}<br /><em>{promo.highlight}</em></h2>
        <p>{promo.body}</p>
        <Link className={styles.cta} href={promo.href}>{promo.action} <span aria-hidden="true">→</span></Link>
      </div>
      <div className={styles.art} aria-hidden="true">
        {promo.category === "rivalry" && (
          <div className={styles.versus}>
            <span className={styles.player}>PLAYER 01</span>
            <strong>VS</strong>
            <span className={styles.player}>PLAYER 02</span>
            <small>{kind === "rematch" ? "HEAD-TO-HEAD SERIES" : kind === "friends" ? "FRIENDLY RIVALRY" : kind === "teammate" ? "THE DEBATE ENDS HERE" : "ONE MATCH. TWO RIVALS."}</small>
          </div>
        )}
        {kind === "event-bracket" && (
          <div className={styles.bracket}>
            <span>YOUR EVENT</span>
            <svg viewBox="0 0 300 180" fill="none" stroke="currentColor" strokeWidth="3">
              <path d="M10 15h55v35h50M10 85h55V50M10 95h55v35h50M10 165h55v-35M115 50h40v40h55M115 130h40V90h55" />
              <circle cx="224" cy="90" r="13" />
            </svg>
            <small>FRIENDS · COMPETITION · COMMUNITY</small>
          </div>
        )}
        {kind === "event-night" && (
          <div className={styles.gameNightDetails}>
            <span>THE GAME</span><span>THE PLAYERS</span><span>THE FORMAT</span>
          </div>
        )}
        {kind === "event-community" && (
          <div className={styles.communityEventMark}>
            <span>YOUR COMMUNITY</span>
            <strong>PLAY<br />TOGETHER.</strong>
          </div>
        )}
        {kind === "good-things" && (
          <div className={styles.longGameArt}><span>THE LONG GAME</span><strong>WORTH<br />BUILDING.</strong><small>TOGETHER, EVERY STEP OF THE WAY</small></div>
        )}
        {kind === "blueprint" && (
          <div className={styles.competitionSlate}>
            <span>GAMEBATTLES / COMPETE</span>
            <strong>PLAY<br /><em>TO WIN.</em></strong>
            <small>LADDERS &nbsp; / &nbsp; MATCHES &nbsp; / &nbsp; TOURNAMENTS</small>
          </div>
        )}
        {kind === "construction" && (
          <div className={styles.buildArt}><span>THE NEXT CHAPTER</span><strong>BUILT<br />TOGETHER.</strong><small>GAMEBATTLES / COMMUNITY</small></div>
        )}
        {kind === "affiliate-creator" && (
          <div className={styles.spotlightFrame}><span>THE COMMUNITY IS THE MAIN EVENT</span><strong>YOUR<br />STORY.</strong></div>
        )}
        {kind === "affiliate-community" && (
          <div className={styles.crewMark}>
            <span>ONE COMMUNITY</span>
            <div aria-hidden="true"><i /><i /><i /><i /><i /></div>
            <strong>BRING<br />YOUR PEOPLE.</strong>
            <small>MAKE YOUR MARK ON GAMEBATTLES</small>
          </div>
        )}
        {kind === "affiliate-awards" && (
          <div className={styles.recognitionMark}><CreatorAwardArt name="GB Affiliate" /><span>COMMUNITY / RECOGNITION</span></div>
        )}
        {promo.category === "games" && (
          <div className={styles.gameArtworkGrid}>
            {featuredGameArtwork.slice(0, 6).map((game) => (
              game.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={game.title} src={game.image} alt="" loading="lazy" decoding="async" />
              ) : null
            ))}
          </div>
        )}
      </div>
      <div className={styles.footer}><span>{promo.tag}</span></div>
    </div>
  );
}
