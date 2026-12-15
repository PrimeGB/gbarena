"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { parseLadderWidgetParams } from "@/lib/widget";
import "../widget.css";

type TeamRow = {
  id: string;
  name: string;
  tag: string | null;
  wins: number;
  losses: number;
  rating_points: number | null;
};

function LadderWidgetInner() {
  const searchParams = useSearchParams();
  const params = parseLadderWidgetParams({
    category: searchParams.get("category"),
    game: searchParams.get("game"),
    ladder: searchParams.get("ladder"),
  });
  const [teams, setTeams] = useState<TeamRow[] | null>(null);
  const [error, setError] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setRefreshTick((t) => t + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data, error: qError } = await supabase
        .from("teams")
        .select("id,name,tag,wins,losses,rating_points")
        .eq("category", params.category)
        .eq("game", params.game)
        .eq("ladder", params.ladder)
        .or("wins.gt.0,losses.gt.0")
        .order("rating_points", { ascending: false })
        .order("wins", { ascending: false })
        .limit(10);
      if (!active) return;
      if (qError) {
        setError("Rankings could not be loaded.");
        setTeams([]);
        return;
      }
      setTeams((data ?? []) as TeamRow[]);
    })().catch(() => {
      if (!active) return;
      setError("Rankings could not be loaded.");
      setTeams([]);
    });
    return () => {
      active = false;
    };
  }, [params.category, params.game, params.ladder, refreshTick]);

  return (
    <section className="gbw-ladder" aria-label="GameBattles ladder rankings">
      <header className="gb-widget-header">
        <div>
          <div className="gb-brand">GAMEBATTLES</div>
          <div className="gb-tagline">WHERE GAMING FINDS ITS EDGE</div>
        </div>
        <span className="gb-widget-label">LADDER RANKINGS</span>
      </header>
      {teams === null ? (
        <p className="gbw-state" role="status">Loading rankings…</p>
      ) : error ? (
        <p className="gbw-state" role="alert">{error}</p>
      ) : teams.length === 0 ? (
        <p className="gbw-state">No ranked teams on this ladder yet. Be the first — join at gamebattles.app.</p>
      ) : (
        <table>
          <thead>
            <tr><th>#</th><th>TEAM</th><th style={{ textAlign: "right" }}>W – L</th></tr>
          </thead>
          <tbody>
            {teams.map((team, i) => (
              <tr key={team.id}>
                <td className="gbw-rank">{i + 1}</td>
                <td>{team.name}{team.tag ? ` [${team.tag}]` : ""}</td>
                <td className="gbw-wl">{team.wins} – {team.losses}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="gbw-ladder-footer">
        <a href="https://gamebattles.app/ladders" target="_blank" rel="noopener noreferrer">
          FULL LADDERS ON GAMEBATTLES ↗
        </a>
      </div>
    </section>
  );
}

export default function LadderWidgetPage() {
  return (
    <Suspense fallback={<p role="status">Loading rankings…</p>}>
      <LadderWidgetInner />
    </Suspense>
  );
}
