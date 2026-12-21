"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { supabase } from "../../lib/supabase";
import SeasonAwardArt from "../components/SeasonAwardArt";
import {
  groupSeasonChampions,
  rareSeasonAchievements,
  seasonBoardHref,
  seasonHonourNames,
  type SeasonHonour,
} from "../../lib/seasonCompetition";
import "../components/season-honours.css";

type Season = {
  id: string;
  number: number | null;
  name: string;
  starts_at: string;
  ends_at: string;
};

type Standing = {
  id: string;
  name: string;
  wins: number;
  losses: number;
  win_pct: number | null;
  rank: number;
};

type SeasonPack = {
  season: Season;
  players: SeasonHonour[];
  teams: SeasonHonour[];
};

const AWARD_TYPES = ["champion", "top10", "undefeated", "iron_competitor", "dynasty"] as const;

function subscribeToClock(callback: () => void) {
  const timer = setInterval(callback, 1000);
  return () => clearInterval(timer);
}

function currentSecond() {
  return Math.floor(Date.now() / 1000) * 1000;
}

function timeParts(endsAt: string, now: number | null) {
  if (!now) return null;
  const diff = new Date(endsAt).getTime() - now;
  if (Number.isNaN(diff)) return null;
  if (diff <= 0) return { ended: true, days: 0, hours: 0, minutes: 0, seconds: 0 };
  const totalSeconds = Math.floor(diff / 1000);
  return {
    ended: false,
    days: Math.floor(totalSeconds / 86400),
    hours: Math.floor((totalSeconds % 86400) / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
  };
}

function StandingList({ title, kind, rows, seasonId }: { title: string; kind: "players" | "teams"; rows: Standing[]; seasonId: string }) {
  const href = (id: string) => (kind === "teams" ? `/teams/${id}` : `/profile/${id}`);
  return (
    <section className="sh-col" aria-label={title}>
      <div className="sh-col-head"><h3>{title}</h3><span>TOP {rows.length || 5}</span></div>
      {rows.length === 0 ? (
        <p className="sh-empty">No matches recorded yet this season.</p>
      ) : (
        <ol className="sh-standing">
          {rows.map((row) => (
            <li key={row.id}>
              <span className={`sh-rank sh-rank-${row.rank}`}>{row.rank}</span>
              <Link className="sh-name" href={href(row.id)}>{row.name}</Link>
              <span className="sh-record">{row.wins}<small>W</small> {row.losses}<small>L</small></span>
            </li>
          ))}
        </ol>
      )}
      <Link className="sh-col-more" href={seasonBoardHref(seasonId, kind, "global")}>Full {kind} standings →</Link>
    </section>
  );
}

export default function SeasonsPage() {
  const now = useSyncExternalStore(subscribeToClock, currentSecond, () => null);
  const [current, setCurrent] = useState<Season | null>(null);
  const [players, setPlayers] = useState<Standing[]>([]);
  const [teams, setTeams] = useState<Standing[]>([]);
  const [history, setHistory] = useState<SeasonPack[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      const currentRes = await supabase.rpc("gb_current_season");
      if (!active) return;
      if (currentRes.error) {
        setError(currentRes.error.message);
        setLoading(false);
        return;
      }
      const season = (currentRes.data as Season | null) || null;
      setCurrent(season);

      const [playersRes, teamsRes, seasonsRes] = await Promise.all([
        season ? supabase.rpc("gb_season_standings", { p_season: season.id, p_kind: "players", p_limit: 5 }) : Promise.resolve({ data: [], error: null }),
        season ? supabase.rpc("gb_season_standings", { p_season: season.id, p_kind: "teams", p_limit: 5 }) : Promise.resolve({ data: [], error: null }),
        supabase.from("seasons").select("id,number,name,starts_at,ends_at")
          .lte("ends_at", new Date().toISOString()).order("starts_at", { ascending: false }).limit(3),
      ]);
      if (!active) return;
      if (playersRes.error || teamsRes.error || seasonsRes.error) {
        setError(playersRes.error?.message || teamsRes.error?.message || seasonsRes.error?.message || "Season data could not be loaded.");
        setLoading(false);
        return;
      }
      setPlayers((playersRes.data || []) as Standing[]);
      setTeams((teamsRes.data || []) as Standing[]);

      const finished = (seasonsRes.data || []) as Season[];
      const packs = await Promise.all(finished.map(async (past) => {
        const [p, t] = await Promise.all([
          supabase.rpc("gb_season_honours", { p_season: past.id, p_kind: "players", p_entity: null, p_limit: 200, p_scope: null }),
          supabase.rpc("gb_season_honours", { p_season: past.id, p_kind: "teams", p_entity: null, p_limit: 200, p_scope: null }),
        ]);
        return { season: past, players: p, teams: t };
      }));
      if (!active) return;
      const historyError = packs.find((pack) => pack.players.error || pack.teams.error);
      if (historyError) {
        setError(`Season history could not be loaded: ${(historyError.players.error || historyError.teams.error)?.message}`);
        setLoading(false);
        return;
      }
      setHistory(packs.map((pack) => ({
        season: pack.season,
        players: ((pack.players.data || []) as SeasonHonour[]).filter((row) => row.honour === "champion"),
        teams: ((pack.teams.data || []) as SeasonHonour[]).filter((row) => row.honour === "champion"),
      })));
      setLoading(false);
    })();
    return () => { active = false; };
  }, []);

  const countdown = current ? timeParts(current.ends_at, now) : null;
  const latest = history[0];
  const latestChampions = latest ? groupSeasonChampions([...latest.players, ...latest.teams]) : [];
  const previous = useMemo(() => history.slice(1), [history]);
  const seasonLabel = current ? current.name : "Season break";

  return (
    <main className="sh-page">
      <div className="sh-shell">
        <header className="sh-header">
          <div>
            <p className="sh-eyebrow">GAMEBATTLES / COMPETITIVE SEASONS</p>
            <h1>Season <span>Hub</span></h1>
            <p className="sh-tagline">One season. One ladder. One set of champions.</p>
          </div>
          <nav className="sh-nav" aria-label="Season links">
            <Link href="/home">Dashboard</Link>
            <Link href="/champions">Hall of Fame</Link>
            <Link href="/awards">Awards</Link>
          </nav>
        </header>

        {error && <p className="sh-error" role="alert">{error}</p>}
        {loading && <div className="sh-loading" role="status">Loading the season…</div>}

        {!loading && !error && (
          <>
            <section className="sh-hero" aria-labelledby="sh-season-title">
              <div className="sh-hero-main">
                <p className="sh-eyebrow">{current ? `SEASON ${current.number ?? ""} · LIVE NOW` : "NO ACTIVE SEASON"}</p>
                <h2 id="sh-season-title">{seasonLabel}</h2>
                {current && countdown ? (
                  countdown.ended ? (
                    <p className="sh-countdown-ended">This season has ended. Final results are being archived.</p>
                  ) : (
                    <div className="sh-countdown" role="timer" aria-label="Time left in the season">
                      <div><strong>{countdown.days}</strong><span>Days</span></div>
                      <i>:</i>
                      <div><strong>{countdown.hours}</strong><span>Hours</span></div>
                      <i>:</i>
                      <div><strong>{countdown.minutes}</strong><span>Mins</span></div>
                      <i>:</i>
                      <div><strong>{countdown.seconds}</strong><span>Secs</span></div>
                    </div>
                  )
                ) : (
                  <p className="sh-countdown-ended">A new season starts soon. Check back for the next countdown.</p>
                )}
                <div className="sh-hero-actions">
                  {current && <Link className="sh-btn" href={seasonBoardHref(current.id, "players", "global")}>Season leaderboard</Link>}
                  <Link className="sh-btn" href="/matches/finder">Find a match</Link>
                  <Link className="sh-btn sh-btn-ghost" href="/tournaments">Tournaments</Link>
                </div>
              </div>
              <div className="sh-hero-side">
                <p className="sh-side-label">SEASON FORMAT</p>
                <ul className="sh-side-list">
                  <li>Monthly UTC seasons</li>
                  <li>5 finalized matches + 1 win to qualify</li>
                  <li>Wins first, then fewest losses</li>
                  <li>Equal records share places</li>
                </ul>
              </div>
            </section>

            {current && (
              <section className="sh-leaders" aria-labelledby="sh-leaders-title">
                <div className="sh-section-head">
                  <h2 id="sh-leaders-title">Current leaders</h2>
                  <span>The standings that decide this season&apos;s champions</span>
                </div>
                <div className="sh-leader-grid">
                  <StandingList title="Players" kind="players" rows={players} seasonId={current.id} />
                  <StandingList title="Teams" kind="teams" rows={teams} seasonId={current.id} />
                </div>
              </section>
            )}

            <section className="sh-awards" aria-labelledby="sh-awards-title">
              <div className="sh-section-head">
                <h2 id="sh-awards-title">Seasonal awards</h2>
                <Link href="/awards">All awards →</Link>
              </div>
              <div className="sh-award-grid">
                {AWARD_TYPES.map((honour) => (
                  <article className="sh-award" key={honour}>
                    <SeasonAwardArt honour={honour} place={honour === "top10" ? 10 : undefined} />
                    <h3>{seasonHonourNames[honour] || honour}</h3>
                    <p>
                      {honour === "champion" ? "Finish #1 in a global, game, or game/ladder board."
                        : honour === "top10" ? "Place in the global season Top 10."
                        : rareSeasonAchievements.find((item) => item.honour === honour)?.rule}
                    </p>
                  </article>
                ))}
              </div>
            </section>

            <section className="sh-history" aria-labelledby="sh-history-title">
              <div className="sh-section-head">
                <h2 id="sh-history-title">Previous champions</h2>
                <Link href="/champions">Full Hall of Fame →</Link>
              </div>
              {previous.length === 0 ? (
                <p className="sh-empty">No earlier seasons archived yet. The first champions will appear here once a season ends.</p>
              ) : (
                <div className="sh-timeline">
                  {previous.map((pack) => {
                    const champs = groupSeasonChampions([...pack.players, ...pack.teams]);
                    return (
                      <article className="sh-season-card" key={pack.season.id}>
                        <div className="sh-season-card-head">
                          <h3>{pack.season.name}</h3>
                          <Link href={`/champions?season=${pack.season.id}`}>View season →</Link>
                        </div>
                        {champs.length === 0 ? (
                          <p className="sh-empty">No champion recorded.</p>
                        ) : (
                          <ul className="sh-champ-list">
                            {champs.map(({ honour, categories }) => (
                              <li key={`${honour.kind}:${honour.entity_id}`}>
                                <span className="sh-champ-kind">{honour.kind === "teams" ? "TEAM" : "PLAYER"}</span>
                                <Link href={honour.kind === "teams" ? `/teams/${honour.entity_id}` : `/profile/${honour.entity_id}`}>{honour.name}</Link>
                                <span className="sh-champ-record">{honour.wins}W · {honour.losses}L</span>
                                <span className="sh-champ-titles">{categories.map((c) => c.scope === "global" ? "Global" : c.label).join(" · ")}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {latest && (
              <section className="sh-recap" aria-labelledby="sh-recap-title">
                <div className="sh-section-head">
                  <h2 id="sh-recap-title">Final season statistics</h2>
                  <span>{latest.season.name}</span>
                </div>
                {latestChampions.length === 0 ? (
                  <p className="sh-empty">No champions have been crowned for {latest.season.name} yet. Final statistics appear here once a season closes with results.</p>
                ) : (
                  <>
                    <div className="sh-recap-grid">
                      <div className="sh-stat"><strong>{latestChampions.length}</strong><span>Champions crowned</span></div>
                      <div className="sh-stat"><strong>{latest.players.length + latest.teams.length}</strong><span>Champion honours</span></div>
                      <div className="sh-stat"><strong>{latest.players.reduce((sum, row) => sum + row.wins, 0)}</strong><span>Player champion wins</span></div>
                      <div className="sh-stat"><strong>{latest.teams.reduce((sum, row) => sum + row.wins, 0)}</strong><span>Team champion wins</span></div>
                    </div>
                    <p className="sh-recap-foot">
                      Full archived results live in the <Link href={`/champions?season=${latest.season.id}`}>Hall of Fame</Link>.
                    </p>
                  </>
                )}
              </section>
            )}
          </>
        )}

        <footer className="sh-footer">
          <p>Seasons run on UTC calendar months. Overall records never reset.</p>
          <div>
            <Link href="/champions">Hall of Fame</Link>
            <Link href="/awards">Season awards</Link>
            <Link href="/players/top?board=season">Season leaderboards</Link>
            <Link href="/tournaments">Tournaments</Link>
            <Link href="/activity">Community activity</Link>
            <Link href="/forums">Forums</Link>
          </div>
        </footer>
      </div>

      <style>{`
        .sh-page{
          --sh-bg:#050b12; --sh-panel:#0a1622; --sh-line:#24425b; --sh-gold:#f2c14e;
          --sh-blue:#2a78ad; --sh-muted:#93a9bb; --sh-white:#f5f8fb;
          min-height:100vh; padding:22px 18px 56px; color:#d7e2ee;
          background:radial-gradient(ellipse at 50% 0,rgba(33,71,99,.32),transparent 46%),var(--sh-bg);
          font-family:var(--font-geist-sans),Tahoma,Verdana,Arial,sans-serif;
        }
        .sh-page *{box-sizing:border-box;}
        .sh-page a{color:inherit;text-decoration:none;}
        .sh-page a:focus-visible{outline:2px solid var(--sh-gold);outline-offset:3px;}
        .sh-shell{width:min(1120px,100%);margin:0 auto;}
        .sh-header{display:flex;align-items:flex-end;justify-content:space-between;gap:18px;flex-wrap:wrap;padding-bottom:16px;border-bottom:1px solid var(--sh-line);}
        .sh-eyebrow{margin:0 0 6px;color:var(--sh-gold);font-size:10px;font-weight:900;letter-spacing:.16em;text-transform:uppercase;}
        .sh-header h1{margin:0;color:var(--sh-white);font-size:clamp(30px,5vw,46px);font-weight:900;letter-spacing:-.03em;line-height:1;}
        .sh-header h1 span{color:var(--sh-gold);}
        .sh-tagline{margin:8px 0 0;color:var(--sh-muted);font-size:13px;}
        .sh-nav{display:flex;flex-wrap:wrap;gap:8px 16px;font-size:12px;font-weight:800;}
        .sh-nav a{color:#bfe0f7;}
        .sh-nav a:hover{color:#fff;}
        .sh-error{margin:16px 0;padding:12px 14px;border:1px solid #7a2b2b;background:#2a1010;color:#ffd7d7;font-size:13px;border-radius:6px;}
        .sh-loading{margin:18px 0;color:var(--sh-muted);font-size:13px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;}
        .sh-hero{display:grid;grid-template-columns:1.4fr 1fr;gap:18px;margin-top:22px;padding:clamp(20px,3vw,32px);border:1px solid #31516b;border-top:3px solid var(--sh-blue);border-radius:10px;background:radial-gradient(ellipse at 88% 10%,rgba(49,112,157,.3),transparent 42%),linear-gradient(116deg,#12334d 0%,#0a1622 65%,#0b1118 100%);}
        .sh-hero h2{margin:0;color:var(--sh-white);font-size:clamp(24px,3.4vw,36px);font-weight:900;letter-spacing:-.02em;}
        .sh-countdown{display:flex;align-items:flex-end;gap:8px;margin:16px 0 4px;}
        .sh-countdown div{display:flex;flex-direction:column;align-items:center;min-width:58px;padding:8px 6px;border:1px solid #2f78af;border-radius:7px;background:rgba(6,18,30,.85);}
        .sh-countdown strong{color:#fff;font-size:clamp(22px,3.4vw,32px);font-weight:900;line-height:1;font-variant-numeric:tabular-nums;}
        .sh-countdown span{margin-top:4px;color:var(--sh-gold);font-size:8.5px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;}
        .sh-countdown i{color:#5f7890;font-style:normal;font-weight:900;padding-bottom:10px;}
        .sh-countdown-ended{margin:16px 0 4px;color:#c2d0db;font-size:14px;}
        .sh-hero-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px;}
        .sh-btn{display:inline-flex;align-items:center;min-height:40px;padding:0 16px;border-radius:5px;background:linear-gradient(180deg,#2a78ad,#174b70);color:#fff;font-size:12px;font-weight:900;}
        .sh-btn:hover{filter:brightness(1.08);}
        .sh-btn-ghost{background:rgba(8,17,26,.72);border:1px solid #526779;color:var(--sh-white);}
        .sh-hero-side{padding:16px 18px;border-left:3px solid var(--sh-gold);background:linear-gradient(145deg,rgba(16,36,53,.9),rgba(8,17,26,.75));}
        .sh-side-label{margin:0 0 10px;color:#8fa4b4;font-size:9px;font-weight:900;letter-spacing:.14em;text-transform:uppercase;}
        .sh-side-list{margin:0;padding:0;list-style:none;display:grid;gap:8px;}
        .sh-side-list li{position:relative;padding-left:14px;color:#d1dce5;font-size:12px;line-height:1.45;}
        .sh-side-list li::before{content:"";position:absolute;top:.55em;left:0;width:5px;height:5px;border-radius:50%;background:var(--sh-gold);}
        .sh-section-head{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin:30px 0 12px;flex-wrap:wrap;}
        .sh-section-head h2{margin:0;color:var(--sh-white);font-size:clamp(18px,2.4vw,24px);font-weight:850;letter-spacing:-.02em;}
        .sh-section-head span{color:var(--sh-muted);font-size:11px;font-weight:700;}
        .sh-section-head a{color:#8bc9f2;font-size:12px;font-weight:800;}
        .sh-section-head a:hover{color:#fff;}
        .sh-leader-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;}
        .sh-col{border:1px solid var(--sh-line);border-radius:9px;background:var(--sh-panel);overflow:hidden;}
        .sh-col-head{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid var(--sh-line);background:linear-gradient(to bottom,#0b5188,#061a2b);}
        .sh-col-head h3{margin:0;color:#fff;font-size:13px;font-weight:900;text-transform:uppercase;letter-spacing:.06em;}
        .sh-col-head span{color:var(--sh-gold);font-size:9px;font-weight:900;letter-spacing:.1em;}
        .sh-standing{margin:0;padding:0;list-style:none;}
        .sh-standing li{display:grid;grid-template-columns:30px 1fr auto;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid rgba(36,66,91,.6);}
        .sh-standing li:last-child{border-bottom:none;}
        .sh-rank{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:#122536;color:#9fc3dd;font-size:11px;font-weight:900;}
        .sh-rank-1{background:linear-gradient(180deg,#f2c14e,#a97b12);color:#1a1200;}
        .sh-rank-2{background:linear-gradient(180deg,#cfd8e0,#7d8a96);color:#10161c;}
        .sh-rank-3{background:linear-gradient(180deg,#d08a4e,#7c4a1e);color:#160d05;}
        .sh-name{color:#e6eef6;font-size:12.5px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
        .sh-name:hover{color:#fff;text-decoration:underline;}
        .sh-record{color:#cfe2f2;font-size:12px;font-weight:900;font-variant-numeric:tabular-nums;}
        .sh-record small{color:#6f8698;font-size:8.5px;margin-right:2px;}
        .sh-col-more{display:block;padding:9px 12px;border-top:1px solid var(--sh-line);color:#8bc9f2;font-size:11px;font-weight:800;}
        .sh-col-more:hover{color:#fff;}
        .sh-empty{margin:0;padding:14px 12px;color:var(--sh-muted);font-size:12px;line-height:1.5;}
        .sh-award-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;}
        .sh-award{padding:14px;border:1px solid var(--sh-line);border-radius:9px;background:var(--sh-panel);text-align:center;}
        .sh-award h3{margin:10px 0 6px;color:#fff;font-size:13px;font-weight:850;}
        .sh-award p{margin:0;color:var(--sh-muted);font-size:11px;line-height:1.5;}
        .sh-timeline{display:grid;gap:12px;}
        .sh-season-card{border:1px solid var(--sh-line);border-radius:9px;background:var(--sh-panel);overflow:hidden;}
        .sh-season-card-head{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid var(--sh-line);background:linear-gradient(to bottom,#0b3a5f,#061a2b);}
        .sh-season-card-head h3{margin:0;color:#fff;font-size:14px;font-weight:900;}
        .sh-season-card-head a{color:#8bc9f2;font-size:11px;font-weight:800;}
        .sh-champ-list{margin:0;padding:0;list-style:none;}
        .sh-champ-list li{display:grid;grid-template-columns:52px 1fr auto;align-items:center;gap:8px;padding:9px 14px;border-bottom:1px solid rgba(36,66,91,.6);}
        .sh-champ-list li:last-child{border-bottom:none;}
        .sh-champ-kind{color:var(--sh-gold);font-size:8.5px;font-weight:900;letter-spacing:.1em;}
        .sh-champ-list a{color:#e6eef6;font-size:12.5px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
        .sh-champ-list a:hover{color:#fff;text-decoration:underline;}
        .sh-champ-record{color:#cfe2f2;font-size:11.5px;font-weight:800;}
        .sh-champ-titles{grid-column:2 / 4;color:#7f95a7;font-size:10px;margin-top:-2px;}
        .sh-recap-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;}
        .sh-stat{padding:16px;border:1px solid var(--sh-line);border-radius:9px;background:var(--sh-panel);text-align:center;}
        .sh-stat strong{display:block;color:var(--sh-gold);font-size:clamp(24px,3.4vw,32px);font-weight:900;line-height:1;}
        .sh-stat span{display:block;margin-top:6px;color:var(--sh-muted);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;}
        .sh-recap-foot{margin:12px 0 0;color:var(--sh-muted);font-size:12px;}
        .sh-recap-foot a{color:#8bc9f2;font-weight:800;}
        .sh-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:34px;padding-top:16px;border-top:1px solid var(--sh-line);color:#74899a;font-size:11px;}
        .sh-footer div{display:flex;flex-wrap:wrap;gap:6px 16px;}
        .sh-footer a{color:#b6c8d5;font-weight:700;}
        .sh-footer a:hover{color:#fff;}
        @media(max-width:760px){
          .sh-page{padding:14px 12px 44px;}
          .sh-hero{grid-template-columns:1fr;}
          .sh-hero-side{border-left:none;border-top:3px solid var(--sh-gold);}
          .sh-leader-grid{grid-template-columns:1fr;}
          .sh-countdown div{min-width:50px;}
          .sh-champ-list li{grid-template-columns:46px 1fr; }
          .sh-champ-record{grid-column:2;}
        }
      `}</style>
    </main>
  );
}