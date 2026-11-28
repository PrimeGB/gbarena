import Link from "next/link";
import InfoPage from "../components/InfoPage";

export const metadata = { title: "Terms of Service - GameBattles" };

export default function TermsPage() {
  return (
    <InfoPage title="Terms of Service" eyebrow="Legal · Updated November 2026">
      <p>
        By creating an account or using GameBattles, you agree to these terms, the <Link href="/rules">rules</Link>,
        our <Link href="/privacy">Privacy Policy</Link> and the <Link href="/credits-terms">Credit Terms</Link>.
        If you do not agree, please do not use the site.
      </p>

      <h2>Independent Community</h2>
      <p>
        GameBattles is a community-run competitive platform. It is not affiliated with, endorsed by, or sponsored by
        any game publisher, developer, console manufacturer, esports organization, or previous competitive gaming
        website. All game names, logos, and images belong to their owners.
      </p>

      <h2>Platform Changes</h2>
      <p>
        GameBattles is actively maintained. Features, ladders, rankings, rules, events, prizes, awards and match procedures
        may be refined over time, and we aim to communicate significant changes to the community.
      </p>

      <h2>Your Account</h2>
      <ul>
        <li>One account per person, with accurate information.</li>
        <li>No selling, trading, sharing or lending accounts.</li>
        <li>No extra accounts to avoid bans, limits or penalties.</li>
        <li>You are responsible for keeping your login safe and for activity on your account.</li>
        <li>Some events, prizes and features may be limited by age or location.</li>
      </ul>

      <h2>Fair Play</h2>
      <p>
        No cheating, hacking, boosting, match fixing, exploiting bugs, false reports or fake evidence. Players and teams
        must follow all posted ladder, match and tournament rules.
      </p>

      <h2>Community Conduct</h2>
      <p>
        Treat everyone with respect. No harassment, hate speech, threats, sexual content, impersonation, spam, scams,
        doxxing, or posting private information. You are responsible for anything you post, and you must have the
        right to share it.
      </p>

      <h2>Results, Awards and Rankings</h2>
      <p>
        Match results, records, points, rankings, trophies, awards, prizes and rewards may be reviewed, adjusted,
        delayed, denied or reversed if cheating, abuse, fraud or rule breaking is found.
      </p>

      <h2>Credits and Payments</h2>
      <p>
        Credits are bought in Canadian dollars through PayPal (using the &quot;Goods and Services&quot; option so the purchase may be
        covered by PayPal&apos;s Purchase Protection), are non-refundable, have no cash value, and can only be used on GameBattles,
        such as for paid tournament entries. Purchases are for players 18 and over. Full details are in the <Link href="/credits-terms">Credit Terms</Link>.
      </p>

      <h2>Moderation and Enforcement</h2>
      <p>
        Staff may warn, mute, restrict, suspend or remove accounts, teams, posts, results, awards, credits or access to
        features when rules are broken or to protect the community. Staff decisions on disputes and reports are final.
        Appeals may be offered but do not guarantee a change.
      </p>

      <h2>No Guarantees</h2>
      <p>
        GameBattles is provided &quot;as is&quot;. We do our best to keep the site running, fair and secure, but we cannot
        promise it will always be available or error-free. To the extent allowed by law, GameBattles is not responsible
        for losses from downtime, data loss, other players&apos; actions, or third-party services.
      </p>

      <h2>Assumption of Risk</h2>
      <p>
        Taking part in matches, ladders, tournaments and community activity is voluntary and at your own risk. You may
        lose matches, credits, entry fees, rankings or awards, and prizes are not guaranteed. By joining you accept that
        outcomes depend on your performance, other players, and staff rulings, which are final.
      </p>

      <h2>Your Content</h2>
      <p>
        You keep ownership of what you post (messages, images, evidence, profiles). By posting it you give GameBattles a
        worldwide, royalty-free licence to host, store, display and distribute it only as needed to run and improve the
        platform. You are responsible for having the right to share anything you post.
      </p>

      <h2>Indemnification</h2>
      <p>
        You agree to hold GameBattles and its staff harmless from claims, damages and costs (including reasonable legal
        fees) arising from your content, your conduct, your breach of these terms, or your use of the site, to the extent
        allowed by law.
      </p>

      <h2>Disputes and Governing Law</h2>
      <p>
        Please raise any concern through <Link href="/support">Support</Link> first so we can try to resolve it. These
        terms are governed by the laws of Canada and the applicable province or territory. Nothing here limits any
        non-waivable rights you have under Canadian consumer or privacy law.
      </p>

      <h2>General</h2>
      <p>
        If any part of these terms is found unenforceable, the rest stays in effect. Our failure to enforce a right is not
        a waiver of it. These terms, together with the <Link href="/rules">Rules</Link>, <Link href="/privacy">Privacy Policy</Link>
        and <Link href="/credits-terms">Credit Terms</Link>, are the whole agreement between you and GameBattles.
      </p>

      <h2>Changes</h2>
      <p>
        We may update these terms as the site grows. Major changes will be posted in the Site Updates thread on the
        forums. Continuing to use the site means you accept the updated terms.
      </p>

      <h2>Contact</h2>
      <p>
        Questions? Visit <Link href="/support">Support / Contact</Link>.
      </p>

      <div className="info-links">
        <Link href="/privacy">Privacy Policy</Link>
        <Link href="/disclaimer">Disclaimer</Link>
        <Link href="/credits-terms">Credit Terms</Link>
      </div>
    </InfoPage>
  );
}
