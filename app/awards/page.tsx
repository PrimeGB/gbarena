"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import AwardArt, { AWARD_CSS, awardAccent } from "./AwardArt";
import { SeasonBadge } from "../components/SeasonHonours";
import "./showcase.css";

type PublicAward = {
  name: string;
  award_group: string;
  purpose: string;
  auto?: boolean;
  cadences?: string[];
  ownership_count?: number;
  recent_count?: number;
  recently_earned?: boolean;
  rarity?: string;
};
type Category = "All" | "Season" | "Yearly" | "Monthly" | "Weekly" | "Weekend" | "Automatic" | "Hard to Earn" | "Special Awards" | "Site Awards" | "Staff";

const categories: Category[] = ["All", "Season", "Yearly", "Monthly", "Weekly", "Weekend", "Automatic", "Hard to Earn", "Special Awards", "Site Awards", "Staff"];
const featuredNames = ["Daily Grind Trophy", "On Fire Trophy", "First Team Founded Badge", "Into the Bracket Trophy"];

function inCategory(award: PublicAward, category: Category) {
  const text = `${award.name} ${award.award_group} ${award.purpose}`.toLowerCase();
  const label = `${award.name} ${award.award_group}`.toLowerCase();
  switch (category) {
    case "All": return award.name !== "GB-OG";
    case "Season": return /\bseason(al)?\b/.test(text);
    case "Yearly": return /\byearly\b|\bannual\b|\bof the year\b/.test(label);
    case "Monthly": return award.cadences?.includes("monthly") === true || /\bmonth(ly)?\b/.test(label) || /\bcalendar month\b/.test(award.purpose.toLowerCase());
    case "Weekly": return award.cadences?.includes("weekly") === true || /\bweek(ly)?\b/.test(label);
    case "Weekend": return /\bweekend\b/.test(label);
    case "Automatic": return award.auto === true;
    case "Hard to Earn": return ["Legendary", "Rare"].includes(award.rarity || "");
    case "Special Awards": return /legacy|special|launch|tester|founder/i.test(award.award_group) || award.name === "GB-OG";
    case "Site Awards": return /site interaction|community/i.test(award.award_group);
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
  const featured = featuredNames.flatMap((name) => {
    const award = catalog.find((item) => item.name === name);
    return award ? [award] : [];
  });

  return (
    <main className="aw-page">
      <style>{AWARD_CSS}</style>
      <div className="aw-shell">
        <header className="aw-hero">
          <div className="aw-hero-copy">
            <p className="aw-eyebrow">GAMEBATTLES · AWARDS &amp; ACHIEVEMENTS</p>
            <h1>Find your next achievement.</h1>
            <p>Big wins, unforgettable moments and the milestones along the way. There&apos;s always something worth playing for.</p>
            <div className="aw-actions"><a className="aw-primary" href="#explore">Explore awards ↓</a><Link className="aw-secondary" href="/challenges">Your challenges →</Link></div>
          </div>
          <Link className="aw-og-claim" href="/awards/gb-og">
            <AwardArt name="GB-OG" group="Legacy" height={150} />
            <strong>GB-OG</strong>
            <span>Click to claim →</span>
          </Link>
        </header>

        {featured.length > 0 && <section className="aw-showcase" aria-labelledby="aw-showcase-title">
          <div className="aw-showcase-heading">
            <div><p className="aw-eyebrow">SOMETHING TO PLAY FOR</p><h2 id="aw-showcase-title">Earn your place.</h2></div>
          </div>
          <div className="aw-featured">
            {featured.map((award) => <article className="aw-feature" key={award.name} style={{ ["--accent" as string]: awardAccent(award.name, award.award_group) }}>
              <div className="aw-feature-art"><AwardArt name={award.name} group={award.award_group} height={180} /></div>
              <span className="aw-feature-label">EARN ME</span>
              <h3>{award.name}</h3>
              <p>{award.purpose}</p>
            </article>)}
          </div>
        </section>}

        <section id="explore" className="aw-explore">
          <div className="aw-section-heading"><div><p className="aw-eyebrow">FIND YOUR NEXT ACHIEVEMENT</p><h2>Explore the collection</h2><p>Choose a category to see what&apos;s possible. Select an award to see how it&apos;s earned.</p></div><Link href="/suggestions">Suggest an award →</Link></div>
          <div className="aw-filters" aria-label="Award categories">
            {categories.map((item) => <button key={item} type="button" className={category === item ? "active" : ""} aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>)}
          </div>
          {category === "Season" && <div className="aw-season">
            <div className="aw-section-heading"><div><h2>Season honours</h2><p>Exclusive editions for champions, top players and rare season achievements.</p></div><Link href="/champions">Explore the Hall of Fame →</Link></div>
            <div className="aw-season-art"><SeasonBadge honour="champion" season="Season edition preview" /><SeasonBadge honour="top10" season="Season edition preview" place={10} /><SeasonBadge honour="undefeated" season="Season edition preview" /></div>
            <p className="aw-muted">Badge previews. Qualify with 5 finalized matches and 1 win; most wins, then fewest losses. Tied places are shared. Rare thresholds are listed in the Hall of Fame. <Link href="/seasons">Visit the Season Hub</Link>.</p>
          </div>}
          <label className="aw-search">Search awards<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by award, category or achievement" /></label>
          {error && <p role="alert" className="aw-error">{error}</p>}
          {loading ? <p className="aw-muted">Loading awards…</p> : !error && <>
            <p className="aw-count">{visible.length} {visible.length === 1 ? "award" : "awards"} · {category}</p>
            {visible.length === 0 ? <p className="aw-empty">No awards found here yet. Try another category or search.</p> : <div className="aw-grid">
              {visible.map((award) => <details className="aw-card" key={award.name} style={{ ["--accent" as string]: awardAccent(award.name, award.award_group) }}>
                <summary>
                  <div className="aw-card-art"><AwardArt name={award.name} group={award.award_group} /></div>
                  {award.recently_earned && <span className="aw-recent">Recently earned</span>}
                  <span className="aw-card-group">{award.name === "GB-OG" ? "Special Award" : award.award_group}</span>
                  <strong>{award.name}</strong>
                  {award.rarity && <span className={`aw-rarity aw-rarity-${award.rarity.toLowerCase()}`}>{award.rarity}</span>}
                  <span className="aw-card-prompt">How to earn +</span>
                </summary>
                <div className="aw-card-details">
                  <p>{award.purpose}</p>
                  <p className="aw-method">{award.auto ? "Earned automatically" : "Staff reviewed or granted"}</p>
                  {typeof award.ownership_count === "number" && <p className="aw-owner-count">{award.ownership_count} {award.ownership_count === 1 ? "player has" : "players have"} earned this award</p>}
                  {award.name === "GB-OG" && <Link href="/awards/gb-og">Click here to claim GB-OG →</Link>}
                </div>
              </details>)}
            </div>}
          </>}
          <p className="aw-footnote">Awards may appear in more than one category. Special awards are listed in their own category. Voided ladder matches do not count toward automatic trophies. Bug Finder is awarded when staff confirm and fix a reported issue. <Link href="/suggestions">Report a bug</Link> while signed in.</p>
        </section>
      </div>
    </main>
  );
}
