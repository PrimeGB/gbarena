"use client";

import Link from "next/link";
import { NEW_PROMOS, type NewPromoKind } from "../../lib/heroSlides";
import { featuredGameArtwork } from "../../lib/ladderCatalog";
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
        {promo.category === "event" && (
          <div className={styles.bracket}>
            <span>{kind === "event-night" ? "GAME NIGHT" : kind === "event-community" ? "YOUR COMMUNITY" : "YOUR EVENT"}</span>
            <svg viewBox="0 0 300 180" fill="none" stroke="currentColor" strokeWidth="3">
              <path d="M10 15h55v35h50M10 85h55V50M10 95h55v35h50M10 165h55v-35M115 50h40v40h55M115 130h40V90h55" />
              <circle cx="224" cy="90" r="13" />
            </svg>
            <small>FRIENDS · COMPETITION · COMMUNITY</small>
          </div>
        )}
        {kind === "slow-start" && (
          <div className={styles.roadAhead}>
            <span>THE LONG GAME</span>
            <i /><i /><i />
            <strong>BUILT<br />TO LAST</strong>
          </div>
        )}
        {kind === "good-things" && (
          <div className={styles.liveArena}>
            <span>GAMEBATTLES / LIVE</span>
            <div><i>01</i><b>LADDERS</b><em>COMPETE</em></div>
            <div><i>02</i><b>RANKINGS</b><em>CLIMB</em></div>
            <div><i>03</i><b>TOURNAMENTS</b><em>WIN</em></div>
            <small>YOUR NEXT MATCH STARTS HERE</small>
          </div>
        )}
        {kind === "blueprint" && (
          <div className={styles.competitionSlate}>
            <span>GAMEBATTLES / COMPETITIVE NETWORK</span>
            <strong>QUEUE<br /><em>UP.</em></strong>
            <div><i>LADDERS</i><i>MATCHES</i><i>RANKINGS</i></div>
            <small>FIND YOUR NEXT CHALLENGE</small>
          </div>
        )}
        {kind === "construction" && (
          <div className={styles.buildArt}>
            <strong>GAMEBATTLES</strong>
            <span>BUILT WITH THE COMPETITIVE COMMUNITY</span>
          </div>
        )}
        {kind === "affiliate-creator" && (
          <div className={styles.spotlightFrame}>
            <span>COMMUNITY FEATURE&nbsp;&nbsp; / &nbsp;&nbsp;01</span>
            <strong>YOUR<br /><em>SPOTLIGHT.</em></strong>
            <small>CREATED TOGETHER. RECOGNIZED TOGETHER.</small>
            <i>GB / COMMUNITY</i>
          </div>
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
          <div className={styles.recognitionMark}>
            <div className={styles.medal}><span>GB</span><strong>COMMUNITY</strong><small>RECOGNITION</small></div>
            <i>BUILD TOGETHER / GET RECOGNIZED</i>
          </div>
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
      <div className={styles.footer}><strong>GAMEBATTLES</strong><span>{promo.tag}</span></div>
    </div>
  );
}
