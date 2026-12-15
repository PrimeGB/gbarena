"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { formatWinRate, sanitizeTeamId } from "@/lib/widget";
import "../widget.css";

type TeamRow = {
  id: string;
  name: string;
  tag: string | null;
  wins: number;
  losses: number;
  rating_points: number | null;
  category: string;
  game: string;
  ladder: string;
};

function TeamWidgetInner() {
  const searchParams = useSearchParams();
  const teamId = sanitizeTeamId(searchParams.get("team"));
  const [team, setTeam] = useState<TeamRow | null>(null);
  const [rank, setRank] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(teamId === null);

  useEffect(() => {
    if (!teamId) return;
    let active = true;
    void (async () => {
      const { data } = await supabase
        .from("teams")
        .select("id,name,tag,wins,losses,rating_points,category,game,ladder")
        .eq("id", teamId)
        .maybeSingle();
      if (!active) return;
      const row = (data ?? null) as TeamRow | null;
      setTeam(row);
      if (row) {
        const { data: ladder } = await supabase
          .from("teams")
          .select("id")
          .eq("category", row.category)
          .eq("game", row.game)
          .eq("ladder", row.ladder)
          .or("wins.gt.0,losses.gt.0")
          .order("rating_points", { ascending: false })
          .order("wins", { ascending: false })
          .limit(500);
        if (!active) return;
        const idx = (ladder ?? []).findIndex((t: { id: string }) => t.id === row.id);
        setRank(idx >= 0 ? idx + 1 : null);
      }
      setLoaded(true);
    })().catch(() => {
      if (!active) return;
      setTeam(null);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [teamId]);

  return (
    <section className="gbw-ladder" aria-label="GameBattles team standings">
      <header className="gb-widget-header">
        <div>
          <div className="gb-brand">GAMEBATTLES</div>
          <div className="gb-tagline">WHERE GAMING FINDS ITS EDGE</div>
        </div>
        <span className="gb-widget-label">TEAM STANDINGS</span>
      </header>
      {!teamId ? (
        <p className="gbw-state">Add ?team=YOUR-TEAM-ID to this widget URL to show a team.</p>
      ) : !loaded ? (
        <p className="gbw-state" role="status">Loading team…</p>
      ) : !team ? (
        <p className="gbw-state">Team not found on GameBattles.</p>
      ) : (
        <>
          <h2 style={{ margin: "12px 0 0", fontSize: 20 }}>
            {team.name}{team.tag ? ` [${team.tag}]` : ""}
          </h2>
          <p className="gbw-state" style={{ paddingTop: 4 }}>
            Ladder rank: {rank ?? "—"} · Record: {team.wins}W – {team.losses}L · Win rate: {formatWinRate(team.wins, team.losses)}
          </p>
          <div className="gbw-ladder-footer">
            <a href={`https://gamebattles.app/teams/${team.id}`} target="_blank" rel="noopener noreferrer">
              VIEW TEAM ON GAMEBATTLES ↗
            </a>
          </div>
        </>
      )}
    </section>
  );
}

export default function TeamWidgetPage() {
  return (
    <Suspense fallback={<p role="status">Loading team…</p>}>
      <TeamWidgetInner />
    </Suspense>
  );
}
