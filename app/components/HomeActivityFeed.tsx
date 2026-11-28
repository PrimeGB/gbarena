"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { competitionActivityLabel } from "../../lib/seasonCompetition";

type ActivityItem = {
  id: string;
  kind: string;
  text: string;
  href?: string;
  at: string;
};

const KIND_ORDER = ["match", "rank", "tournament", "team", "award", "season", "rival", "friend"] as const;

function timeAgo(iso: string) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const secs = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (secs < 60) return "just now";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function kindRank(kind: string) {
  const index = KIND_ORDER.indexOf(kind as (typeof KIND_ORDER)[number]);
  return index === -1 ? KIND_ORDER.length : index;
}

export default function HomeActivityFeed({ variant = "panel" }: { variant?: "panel" | "section" }) {
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      const { data, error: feedError } = await supabase.rpc("gb_recent_activity", {
        p_limit: 14,
        p_following_only: false,
      });
      if (!active) return;
      if (feedError) {
        setError(feedError.message);
      } else {
        setItems(((data || []) as ActivityItem[]).slice(0, 12));
      }
      setLoaded(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  const sorted = [...items].sort((a, b) => kindRank(a.kind) - kindRank(b.kind));

  return (
    <section className={`ha ha-${variant}`} aria-labelledby="ha-title">
      <header className="ha-head">
        <div>
          <p className="ha-eyebrow">Live from the community</p>
          <h2 id="ha-title" className="ha-title">Recent Activity</h2>
        </div>
        <Link className="ha-more" href="/activity">View all <span aria-hidden="true">→</span></Link>
      </header>

      <div className="ha-list" tabIndex={0} aria-label="Recent competition activity">
        {!loaded && !error && <p className="ha-message">Loading recent activity…</p>}
        {error && <p className="ha-message" role="alert">Could not load activity right now.</p>}
        {loaded && !error && sorted.length === 0 && (
          <p className="ha-message">No activity yet. Play a match, join a team, or climb a ladder to get things moving.</p>
        )}
        {sorted.map((item) => (
          <article className={`ha-item ha-kind-${item.kind}`} key={item.id}>
            <span className="ha-kind">{competitionActivityLabel(item.kind)}</span>
            {item.href ? (
              <Link className="ha-text" href={item.href}>{item.text}</Link>
            ) : (
              <p className="ha-text">{item.text}</p>
            )}
            <time className="ha-time" dateTime={item.at}>{timeAgo(item.at)}</time>
          </article>
        ))}
      </div>

      <style>{`
        .ha{
          --ha-bg:#08131d;
          --ha-line:#1f3b52;
          --ha-gold:#f2c14e;
          --ha-muted:#93a9bb;
          display:flex;
          flex-direction:column;
          min-height:0;
          color:#dbe7f1;
          background:linear-gradient(to bottom,#0a1a2a,#050d15);
          font-family:var(--font-geist-sans),Tahoma,Verdana,Arial,sans-serif;
        }
        .ha-panel{
          height:100%;
          border:1px solid #006bad;
          box-shadow:inset 0 0 0 1px rgba(0,42,75,.7);
          overflow:hidden;
        }
        .ha-section{
          border:1px solid #24577b;
          border-radius:10px;
          padding:16px 14px;
          margin-top:18px;
        }
        .ha-head{
          display:flex;
          align-items:flex-end;
          justify-content:space-between;
          gap:10px;
          padding:10px 12px;
          border-bottom:1px solid var(--ha-line);
          background:linear-gradient(to bottom,#0b5188,#061a2b);
          flex-shrink:0;
        }
        .ha-eyebrow{
          margin:0 0 3px;
          color:var(--ha-gold);
          font-size:9px;
          font-weight:900;
          letter-spacing:.12em;
          text-transform:uppercase;
        }
        .ha-title{
          margin:0;
          color:#fff;
          font-size:clamp(13px,1.1vw,17px);
          font-weight:900;
          letter-spacing:.02em;
          text-transform:uppercase;
          text-shadow:0 1px 2px #000;
        }
        .ha-more{
          color:#bfe0f7;
          font-size:10px;
          font-weight:800;
          text-decoration:none;
          white-space:nowrap;
        }
        .ha-more:hover{color:#fff;}
        .ha-list{
          flex:1;
          min-height:0;
          overflow-y:auto;
          overscroll-behavior:contain;
          scrollbar-color:#355774 #08131d;
          scrollbar-width:thin;
          padding:4px 0;
        }
        .ha-message{
          margin:0;
          padding:14px 12px;
          color:var(--ha-muted);
          font-size:11px;
          line-height:1.5;
        }
        .ha-item{
          position:relative;
          padding:9px 12px 9px 14px;
          border-bottom:1px solid rgba(31,59,82,.7);
          border-left:3px solid #2a78ad;
          background:rgba(9,20,31,.5);
        }
        .ha-item:last-child{border-bottom:none;}
        .ha-kind{
          display:block;
          color:#8fc4e8;
          font-size:8.5px;
          font-weight:900;
          letter-spacing:.1em;
          text-transform:uppercase;
        }
        .ha-text{
          display:block;
          margin-top:3px;
          color:#e6eef6;
          font-size:11.5px;
          line-height:1.45;
          text-decoration:none;
          overflow-wrap:anywhere;
        }
        a.ha-text:hover{color:#fff;text-decoration:underline;}
        .ha-time{
          display:block;
          margin-top:3px;
          color:#6f8698;
          font-size:9px;
          font-weight:700;
        }
        .ha-kind-match{border-left-color:#3fbf7f;}
        .ha-kind-rank{border-left-color:#f2c14e;}
        .ha-kind-tournament{border-left-color:#b07cf0;}
        .ha-kind-team{border-left-color:#3f9bf0;}
        .ha-kind-award{border-left-color:#f08a3f;}
        .ha-kind-season{border-left-color:#f2c14e;}
        .ha-kind-rival{border-left-color:#e0564f;}
        .ha-kind-friend{border-left-color:#e07ad0;}
        @media(max-width:768px){
          .ha-section{padding:14px 12px;}
          .ha-title{font-size:14px;}
          .ha-text{font-size:12px;}
        }
      `}</style>
    </section>
  );
}