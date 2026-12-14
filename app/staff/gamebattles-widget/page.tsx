"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/lib/useUser";

type PlayerWidgetProps = {
  username: string;
  profileUrl: string;
  ladderRank: string | number;
  wins: number;
  losses: number;
  winRate: string;
  recentResults: ("W" | "L")[];
  ghostByteSrc: string;
};

export function GameBattlesPlayerWidget({
  username,
  profileUrl,
  ladderRank,
  wins,
  losses,
  winRate,
  recentResults,
  ghostByteSrc,
}: PlayerWidgetProps) {
  const stats = [
    { label: "LADDER RANK", value: `#${ladderRank}` },
    { label: "WINS", value: wins },
    { label: "LOSSES", value: losses },
    { label: "WIN RATE", value: winRate },
  ];

  return (
    <section className="gb-widget">
      <header className="gb-widget-header">
        <div>
          <div className="gb-brand">GAMEBATTLES</div>
          <div className="gb-tagline">
            WHERE GAMING FINDS ITS EDGE
          </div>
        </div>
        <span className="gb-widget-label">PLAYER PROFILE</span>
      </header>

      <div className="gb-widget-body">
        <div className="gb-ghost-frame">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ghostByteSrc} alt="GameBattles GhostByte" width={160} />
        </div>

        <div className="gb-player-info">
          <h2>{username}</h2>
          <span className="gb-player-type">
            COMPETITIVE PLAYER
          </span>
          <p>GameBattles profile and verified public stats</p>

          <div className="gb-stat-grid">
            {stats.map((stat) => (
              <div className="gb-stat" key={stat.label}>
                <span>{stat.label}</span>
                <strong>{stat.value}</strong>
              </div>
            ))}
          </div>

          <div className="gb-recent">
            <span>RECENT RESULTS</span>
            <strong>{recentResults.join("  •  ")}</strong>
          </div>
        </div>
      </div>

      <footer className="gb-widget-footer">
        <a href={profileUrl} target="_blank" rel="noopener noreferrer">
          VIEW GAMEBATTLES PROFILE ↗
        </a>
      </footer>
    </section>
  );
}

export default function GameBattlesWidgetPage() {
  const { user, loading } = useUser();
  const [access, setAccess] = useState<{
    identity: string;
    allowed: boolean;
    error: string;
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    const identity = user.id;
    let active = true;

    void (async () => {
      const [profile, portal] = await Promise.all([
        supabase.from("profiles").select("role").eq("id", identity).maybeSingle(),
        supabase.rpc("staff_has_portal_access"),
      ]);
      if (!active) return;
      setAccess({
        identity,
        allowed: profile.data?.role === "owner" && portal.data === true,
        error: profile.error || portal.error
          ? "Founder access could not be checked. Please reload."
          : "",
      });
    })().catch(() => {
      if (active) {
        setAccess({
          identity,
          allowed: false,
          error: "Founder access could not be checked. Please reload.",
        });
      }
    });

    return () => {
      active = false;
    };
  }, [user]);

  if (loading || (user && access?.identity !== user.id)) {
    return <main><p role="status">Checking Founder access...</p></main>;
  }
  if (!user) {
    return <main><p>Please sign in to access the Founder work area.</p></main>;
  }
  if (access?.error) {
    return <main><p role="alert">{access.error}</p></main>;
  }
  if (!access?.allowed) {
    return <main><p role="alert">This account does not have access to this Founder work area.</p></main>;
  }

  return (
    <main>
      <h1>GameBattles Widget</h1>
      <p>Template preview with sample data, not live player stats.</p>
      <GameBattlesPlayerWidget
        username="SamplePlayer"
        profileUrl="/members"
        ladderRank={12}
        wins={24}
        losses={9}
        winRate="72.7%"
        recentResults={["W", "W", "L", "W", "W"]}
        ghostByteSrc="/mascot-gamebattles-hd.webp"
      />
    </main>
  );
}
