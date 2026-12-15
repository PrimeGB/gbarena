"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import "../widget.css";

type MatchRow = {
  id: string;
  posting_team_id: string | null;
  accepting_team_id: string | null;
  winning_team_id: string | null;
  losing_team_id: string | null;
  created_at: string;
};

function teamLabel(id: string | null, names: Map<string, string>): string {
  if (!id) return "TBD";
  return names.get(id) ?? "Team";
}

export default function ResultsWidgetPage() {
  const [matches, setMatches] = useState<MatchRow[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data, error: qError } = await supabase
        .from("matches")
        .select("id,posting_team_id,accepting_team_id,winning_team_id,losing_team_id,created_at")
        .eq("status", "completed")
        .order("created_at", { ascending: false })
        .limit(10);
      if (!active) return;
      if (qError) {
        setError("Recent results could not be loaded.");
        setMatches([]);
        return;
      }
      const rows = (data ?? []) as MatchRow[];
      setMatches(rows);
      const ids = Array.from(new Set(rows.flatMap((m) => [m.winning_team_id, m.losing_team_id, m.posting_team_id, m.accepting_team_id]).filter((v): v is string => Boolean(v))));
      if (ids.length) {
        const { data: teams } = await supabase.from("teams").select("id,name,tag").in("id", ids);
        if (!active) return;
        const map = new Map<string, string>();
        for (const t of teams ?? []) {
          map.set(t.id as string, `${t.name}${t.tag ? ` [${t.tag}]` : ""}`);
        }
        setNames(map);
      }
    })().catch(() => {
      if (!active) return;
      setError("Recent results could not be loaded.");
      setMatches([]);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="gbw-ladder" aria-label="GameBattles recent results">
      <header className="gb-widget-header">
        <div>
          <div className="gb-brand">GAMEBATTLES</div>
          <div className="gb-tagline">WHERE GAMING FINDS ITS EDGE</div>
        </div>
        <span className="gb-widget-label">RECENT RESULTS</span>
      </header>
      {matches === null ? (
        <p className="gbw-state" role="status">Loading results…</p>
      ) : error ? (
        <p className="gbw-state" role="alert">{error}</p>
      ) : matches.length === 0 ? (
        <p className="gbw-state">No completed matches yet. Start one at gamebattles.app.</p>
      ) : (
        <table>
          <thead>
            <tr><th>RESULT</th><th style={{ textAlign: "right" }}>DATE</th></tr>
          </thead>
          <tbody>
            {matches.map((m) => (
              <tr key={m.id}>
                <td>
                  <strong>{teamLabel(m.winning_team_id ?? m.posting_team_id, names)}</strong>
                  {" def. "}
                  {teamLabel(m.losing_team_id ?? m.accepting_team_id, names)}
                </td>
                <td className="gbw-wl">{new Date(m.created_at).toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="gbw-ladder-footer">
        <a href="https://gamebattles.app/matches/finder" target="_blank" rel="noopener noreferrer">
          FIND A MATCH ON GAMEBATTLES ↗
        </a>
      </div>
    </section>
  );
}
