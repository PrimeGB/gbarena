"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import AwardArt, { AWARD_CSS, awardAccent } from "./AwardArt";
import { SeasonBadge } from "../components/SeasonHonours";
import "./showcase.css";

type PublicAward = { name: string; award_group: string; purpose: string; auto?: boolean; cadences?: string[] };
type Category = "All" | "Season" | "Yearly" | "Monthly" | "Weekly" | "Weekend" | "Automatic" | "Hard to Earn" | "Special & Site" | "Staff";

const categories: Category[] = ["All", "Season", "Yearly", "Monthly", "Weekly", "Weekend", "Automatic", "Hard to Earn", "Special & Site", "Staff"];

function inCategory(award: PublicAward, category: Category) {
  const text = `${award.name} ${award.award_group} ${award.purpose}`.toLowerCase();
  const label = `${award.name} ${award.award_group}`.toLowerCase();
  switch (category) {
    case "All": return true;
    case "Season": return /\bseason(al)?\b/.test(text);
    case "Yearly": return /\byearly\b|\bannual\b|\bof the year\b/.test(label);
    case "Monthly": return award.cadences?.includes("monthly") === true || /\bmonth(ly)?\b/.test(label) || /\bcalendar month\b/.test(award.purpose.toLowerCase());
    case "Weekly": return award.cadences?.includes("weekly") === true || /\bweek(ly)?\b/.test(label);
    case "Weekend": return /\bweekend\b/.test(label);
    case "Automatic": return award.auto === true;
    case "Hard to Earn": return /legend|immortal|undefeated|world champion|dominant force|ladder ascent|hall of fame/i.test(text);
    case "Special & Site": return /legacy|special|site interaction|community|launch|tester|founder/i.test(award.award_group) || award.name === "OG-GB";
    case "Staff": return /\bstaff\b|service/i.test(award.award_group);
  }
}

export default function AwardsPage() {
  const [catalog, setCatalog] = useState<PublicAward[]>([]);
  const [category, setCategory] = useState<Category>("All");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    void supabase.rpc("staff_public_award_catalog").then(({ data, error: catalogError }) => {
      if (!mounted) return;
      if (catalogError) setError(`The award catalog could not be loaded: ${catalogError.message}`);
      else setCatalog((data || []) as PublicAward[]);
      setLoading(false);
    });
    return () => { mounted = false; };
  }, []);

  const visible = catalog.filter((award) => inCategory(award, category) &&
    `${award.name} ${award.award_group} ${award.purpose}`.toLowerCase().includes(query.trim().toLowerCase()));
  const ogAvailable = catalog.some((award) => award.name === "OG-GB");

  return (
    <main className="aw-page">
      <style>{AWARD_CSS}</style>
      <div className="aw-shell">
        <header className="aw-hero">
          <div className="aw-hero-copy">
            <p className="aw-eyebrow">AWARDS &amp; ACHIEVEMENTS · YOUR STORY. YOUR LEGACY.</p>
            <h1>Every award has a story.</h1>
            <p>From your first win to unforgettable seasons, discover the achievements that make your GameBattles journey yours.</p>
            <div className="aw-actions"><a className="aw-primary" href="#explore">Explore the awards</a><Link className="aw-secondary" href="/challenges">Your challenges →</Link></div>
          </div>
          <div className="aw-hero-art"><AwardArt name="OG-GB" group="Legacy" height={220} /><span>THE ORIGINALS NEVER FADE</span></div>
        </header>

        <section className="aw-legacy">
          <div><p className="aw-eyebrow">A TRIBUTE TO THE ORIGINALS</p><h2>OG-GB <span>· Your legacy lives on</span></h2>
            <p>Part of the original GameBattles? Bring your history with you. Share your old username, rank and story for staff review.</p>
          </div>
          {ogAvailable ? <Link className="aw-primary" href="/awards/og-gb">Claim OG-GB →</Link> : <span className="aw-muted">OG-GB preview</span>}
        </section>

        <section className="aw-season">
          <div className="aw-section-heading"><div><p className="aw-eyebrow">MAKE YOUR MARK</p><h2>Season honours</h2><p>Exclusive editions for champions, top players and rare season achievements.</p></div><Link href="/champions">Explore the Hall of Fame →</Link></div>
          <div className="aw-season-art"><SeasonBadge honour="champion" season="Season edition preview" /><SeasonBadge honour="top10" season="Season edition preview" place={10} /><SeasonBadge honour="undefeated" season="Season edition preview" /></div>
          <p className="aw-muted">Badge previews. Qualify with 5 finalized matches and 1 win; most wins, then fewest losses. Tied places are shared. Rare thresholds are listed in the Hall of Fame. <Link href="/seasons">Visit the Season Hub</Link>.</p>
        </section>

        <section id="explore" className="aw-explore">
          <div className="aw-section-heading"><div><p className="aw-eyebrow">FIND YOUR NEXT ACHIEVEMENT</p><h2>Explore the collection</h2><p>Choose a category or browse everything. Select an award to see how it&apos;s earned.</p></div><Link href="/suggestions">Suggest an award →</Link></div>
          <div className="aw-filters" aria-label="Award categories">
            {categories.map((item) => <button key={item} type="button" className={category === item ? "active" : ""} aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>)}
          </div>
          <label className="aw-search">Search awards<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by award, category or achievement" /></label>
          {error && <p role="alert" className="aw-error">{error}</p>}
          {loading ? <p className="aw-muted">Loading awards…</p> : !error && <>
            <p className="aw-count">{visible.length} {visible.length === 1 ? "award" : "awards"} · {category}</p>
            {visible.length === 0 ? <p className="aw-empty">No awards found here yet. Try another category or search.</p> : <div className="aw-grid">
              {visible.map((award) => <details className="award-card aw-card" key={award.name} style={{ ["--accent" as string]: awardAccent(award.name, award.award_group) }}>
                <summary><div className="award-stage"><AwardArt name={award.name} group={award.award_group} /></div><span className="aw-card-group">{award.award_group}</span><strong>{award.name}</strong><span className="aw-card-prompt">How to earn +</span></summary>
                <div className="aw-card-details"><p>{award.purpose}</p><p className="aw-method">{award.auto ? "Earned automatically" : "Staff reviewed or granted"}</p>{award.name === "OG-GB" && <Link href="/awards/og-gb">Click here to claim OG-GB →</Link>}</div>
              </details>)}
            </div>}
          </>}
          <p className="aw-footnote">Awards may appear in more than one category. Voided ladder matches do not count toward automatic trophies. Bug Finder is awarded when staff confirm and fix a reported issue. <Link href="/suggestions">Report a bug</Link> while signed in.</p>
        </section>
      </div>
    </main>
  );
}
