import Link from "next/link";
import Image from "next/image";
import HomeActivityFeed from "./HomeActivityFeed";
import styles from "./MobileHome.module.css";
import { DISCORD_URL } from "../../lib/social";

const platforms = [
  { name: "PlayStation", image: "/games/r6-3.jpg", href: "/ladders/playstation" },
  { name: "Xbox", image: "/games/r6-1.jpg", href: "/ladders/xbox" },
  { name: "Nintendo", image: "/games/fn-3.jpg", href: "/ladders/nintendo" },
  { name: "PC", image: "/games/r6-2.jpg", href: "/ladders/pc" },
  { name: "Mobile", image: "/games/cod-mobile.jpg", href: "/ladders/mobile" },
];

export default function MobileHome() {
  return (
    <div className={styles.home}>
      <header className={styles.hero}>
        <div className={styles.brand}>
          <Image src="/logo-emblem.png" alt="" width={100} height={100} priority />
          <div className={styles.wordmark}>
            <span>GameBattles</span>
            <small>WHERE GAMING FINDS ITS EDGE</small>
          </div>
        </div>
        <h1>Find your game.<br />Make your mark.</h1>
        <p className={styles.intro}>Build your team, compete on the ladder, and join a community that loves the game.</p>
        <form action="/search" className={styles.search} role="search">
          <input name="q" aria-label="Search GameBattles" placeholder="Search GameBattles" autoComplete="off" />
          <button type="submit">Search</button>
        </form>
        <div className={styles.actions}>
          <Link className={styles.primary} href="/getting-started">Get started <span aria-hidden="true">→</span></Link>
        </div>
      </header>

      <section className={styles.section} aria-labelledby="mobile-play">
        <div className={styles.sectionHead}>
          <div><p className={styles.eyebrow}>READY TO COMPETE?</p><h2 id="mobile-play">Pick your platform</h2></div>
          <Link href="/ladders">All ladders <span aria-hidden="true">→</span></Link>
        </div>
        <div className={styles.platforms}>
          {platforms.map(({ name, image, href }) => (
            <Link className={styles.platform} key={href} href={href}>
              <Image className={styles.platformImage} src={image} alt="" fill sizes="(max-width: 768px) 50vw, 0px" />
              <span className={styles.platformLabel}>
                <span className={styles.platformName}>{name}<small>Explore ladders</small></span>
                <span className={styles.platformArrow} aria-hidden="true">→</span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <HomeActivityFeed variant="section" />

      <section className={styles.feature}>
        <div><p className={styles.eyebrow}>FRIENDS OR RIVALS</p><h2>Ready for a 1v1?</h2><p>Create a team for a solos ladder and challenge your friends.</p></div>
        <div className={styles.featureLinks}><Link href="/teams/create">Create a team →</Link><Link href="/teams/top">Top teams →</Link></div>
      </section>

      <section className={styles.section} aria-labelledby="mobile-discover">
        <div className={styles.sectionHead}><div><p className={styles.eyebrow}>MORE TO EXPLORE</p><h2 id="mobile-discover">The community</h2></div></div>
        <nav className={styles.list} aria-label="Community">
          <Link href="/seasons"><span><strong>Season Hub</strong><small>Countdown, standings, and champions</small></span><b aria-hidden="true">→</b></Link>
          <Link href="/tournaments"><span><strong>Tournaments</strong><small>Explore events and free weekly cups</small></span><b aria-hidden="true">→</b></Link>
          <Link href="/tournaments/request"><span><strong>Host a friendly tournament</strong><small>Tell staff about your event idea</small></span><b aria-hidden="true">→</b></Link>
          <Link href="/ambassadors"><span><strong>GameBattles Ambassadors / Affiliates</strong><small>Help grow the community and earn recognition</small></span><b aria-hidden="true">→</b></Link>
          <Link href="/forums"><span><strong>Forums</strong><small>Join the conversation</small></span><b aria-hidden="true">→</b></Link>
          <Link href="/latest-news"><span><strong>Latest news</strong><small>Catch up on GameBattles</small></span><b aria-hidden="true">→</b></Link>
        </nav>
      </section>

      <footer className={styles.footer}>
        <nav aria-label="More GameBattles links">
          <Link href="/members">Members</Link><Link href="/awards">Awards &amp; Achievements</Link><Link href="/champions">Hall of Fame</Link><Link href="/general-info">General info</Link><Link href="/about">About</Link><Link href="/history">History</Link><Link href="/suggestions">Suggestions</Link><a href={DISCORD_URL}>Discord</a>
          <span className={styles.footerSectionTitle}>Contact Us</span>
          <Link href="/support">Support / Contact</Link><Link href="/staff">Staff</Link>
          <Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/disclaimer">Disclaimer</Link><Link className={styles.footerLegalLink} href="/rules">Rules</Link>
        </nav>
      </footer>
    </div>
  );
}
