import { supabase } from "./supabase";
import { platformLabel } from "./competitionConfig";
import { gamingCategories, gamingGames } from "./gamingAccounts";

export type LeaderRow = {
  id: string;
  label: string;
  value: number;
  sub: string;
  href?: string;
};

export type LeaderboardResult = {
  rows: LeaderRow[];
  note?: string;
  series?: { label: string; value: number }[];
};

type TeamRow = {
  id: string;
  name: string | null;
  tag: string | null;
  rating_points: number | null;
  wins: number | null;
  losses: number | null;
  platform: string | null;
  category: string | null;
  game: string | null;
  ladder: string | null;
  created_at: string | null;
  region?: string | null;
  current_streak?: number | null;
};

type RankMovementRow = {
  team_id: string;
  previous_place: number | string | null;
  current_place: number | string | null;
  recorded_at: string;
};

function teamLabel(t: TeamRow) {
  return `${t.tag ? `[${t.tag}] ` : ""}${t.name || "Unnamed Team"}`;
}

function winPct(w: number, l: number) {
  const total = w + l;
  return total ? `${Math.round((w / total) * 100)}%` : "—";
}

async function loadTeams(filter?: (t: TeamRow) => boolean): Promise<TeamRow[]> {
  const { data, error } = await supabase
    .from("teams")
    .select("*")
    .or("wins.gt.0,losses.gt.0")
    .order("rating_points", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  const rows = (data || []) as TeamRow[];
  return filter ? rows.filter(filter) : rows;
}

async function loadRankMovements(ascending: boolean, limit: number): Promise<RankMovementRow[]> {
  const { data, error } = await supabase
    .from("team_match_rank_movement")
    .select("team_id,previous_place,current_place,recorded_at")
    .order("recorded_at", { ascending })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data || []) as RankMovementRow[];
}

function toRow(t: TeamRow, value: number, sub: string): LeaderRow {
  return { id: t.id, label: teamLabel(t), value, sub, href: `/teams/${t.id}` };
}

export async function globalBoard(): Promise<LeaderboardResult> {
  const teams = await loadTeams();
  return {
    rows: teams.map((t) => toRow(t, t.rating_points ?? 100, `${platformLabel(t.platform)} · ${winPct(t.wins || 0, t.losses || 0)}`)),
    note: "Top teams across every game and platform, ranked by rating.",
  };
}

export async function gameBoard(game: string): Promise<LeaderboardResult> {
  const search = game.trim().toLowerCase();
  const category = gamingCategories.find((item) =>
    item.value.toLowerCase() === search || item.label.toLowerCase() === search,
  );
  const matchingGames = gamingGames.filter((item) =>
    item.value.toLowerCase() === search || item.label.toLowerCase() === search,
  );
  const query = supabase
    .from("teams")
    .select("*")
    .or("wins.gt.0,losses.gt.0");
  const filtered = category
    ? query.eq("category", category.value)
    : query.in("game", matchingGames.length ? [...new Set(matchingGames.map((item) => item.value))] : [search]);
  const { data, error } = await filtered.order("rating_points", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  const teams = (data || []) as TeamRow[];
  return { rows: teams.map((t) => toRow(t, t.rating_points ?? 100, `${platformLabel(t.platform)} · ${winPct(t.wins || 0, t.losses || 0)}`)) };
}

export async function platformBoard(platform: string): Promise<LeaderboardResult> {
  const teams = await loadTeams((t) => (t.platform || "").toLowerCase() === platform.toLowerCase());
  return { rows: teams.map((t) => toRow(t, t.rating_points ?? 100, `${t.game || "All games"} · ${winPct(t.wins || 0, t.losses || 0)}`)) };
}

export async function ladderBoard(category: string, game: string, ladder: string): Promise<LeaderboardResult> {
  const teams = await loadTeams((t) => t.category === category && t.game === game && t.ladder === ladder);
  return { rows: teams.map((t) => toRow(t, t.rating_points ?? 100, `${platformLabel(t.platform)} · ${winPct(t.wins || 0, t.losses || 0)}`)) };
}

export async function regionalBoard(region: string): Promise<LeaderboardResult> {
  const teams = await loadTeams((t) => (t.region || "Unspecified") === region);
  return {
    rows: teams.map((t) => toRow(t, t.rating_points ?? 100, `${t.game || "All games"} · ${platformLabel(t.platform)}`)),
    note: "Regional standings populate as teams set a region on their profile.",
  };
}

export async function playerBoard(): Promise<LeaderboardResult> {
  const { data, error } = await supabase.rpc("gb_player_xp_leaderboard", {
    p_limit: 100,
    p_recent_days: null,
  });
  if (error) throw new Error(error.message);
  const rows = (data || []) as { player_id: string; username: string | null; xp: number }[];
  return {
    rows: rows.map((p) => ({ id: p.player_id, label: p.username || "Player", value: p.xp, sub: `${p.xp.toLocaleString()} XP`, href: `/profile?userId=${encodeURIComponent(p.player_id)}` })),
    note: "Individual players ranked by earned XP.",
  };
}

export async function rookieBoard(): Promise<LeaderboardResult> {
  const { data, error } = await supabase.rpc("gb_player_xp_leaderboard", {
    p_limit: 100,
    p_recent_days: 90,
  });
  if (error) throw new Error(error.message);
  const rows = (data || []) as { player_id: string; username: string | null; xp: number }[];
  return {
    rows: rows.map((p) => ({ id: p.player_id, label: p.username || "Player", value: p.xp, sub: `${p.xp.toLocaleString()} XP · joined recently`, href: `/profile?userId=${encodeURIComponent(p.player_id)}` })),
    note: "Best rookies: players who joined in the last 90 days, ranked by XP.",
  };
}

export async function improvedBoard(): Promise<LeaderboardResult> {
  const [movements, teams] = await Promise.all([loadRankMovements(false, 1000), loadTeams()]);
  const teamsById = new Map(teams.map((team) => [team.id, team]));
  const rows: LeaderRow[] = [];
  for (const movement of movements) {
    const team = teamsById.get(movement.team_id);
    const delta = Number(movement.previous_place) - Number(movement.current_place);
    if (team && Number.isFinite(delta) && delta > 0) {
      rows.push({
        id: team.id,
        label: teamLabel(team),
        value: delta,
        sub: `Improved ${delta} places`,
        href: `/teams/${team.id}`,
      });
    }
  }
  rows.sort((a, b) => b.value - a.value);
  if (!rows.length) {
    return {
      rows: teams.slice(0, 50).map((t) => toRow(t, t.wins || 0, `${t.wins || 0} wins`)),
      note: "Most improved by recent rank movement. Showing win leaders until a team moves up the ladder.",
    };
  }
  return { rows, note: "Most improved teams by their latest recorded rank movement." };
}

export async function streakBoard(): Promise<LeaderboardResult> {
  const teams = await loadTeams();
  return {
    rows: teams
      .map((t) => toRow(t, t.current_streak ?? t.wins ?? 0, t.current_streak != null ? `${t.current_streak} win streak` : `${t.wins || 0} wins`))
      .sort((a, b) => b.value - a.value)
      .slice(0, 50),
    note: "Current win streaks. Teams without a tracked streak fall back to total wins.",
  };
}

export async function activeBoard(): Promise<LeaderboardResult> {
  const { data, error } = await supabase.rpc("gb_player_activity_leaderboard", { p_limit: 50 });
  if (error) throw new Error(error.message);
  const rows = (data || []) as { player_id: string; username: string | null; matches: number }[];
  return {
    rows: rows.map((player) => ({
      id: player.player_id,
      label: player.username || "Player",
      value: player.matches,
      sub: `${player.matches} matches`,
      href: `/profile?userId=${encodeURIComponent(player.player_id)}`,
    })),
    note: "Most active competitors by matches played.",
  };
}

export async function historySeries(): Promise<LeaderboardResult> {
  const [movements, teams] = await Promise.all([loadRankMovements(true, 200), loadTeams()]);
  const teamsById = new Map(teams.map((team) => [team.id, team]));
  const points = movements
    .filter((movement) => movement.previous_place != null && movement.current_place != null)
    .map((movement) => {
      const team = teamsById.get(movement.team_id);
      return {
        label: `${team ? teamLabel(team) : "Team movement"} · ${String(movement.recorded_at).slice(5, 10)}`,
        value: Number(movement.previous_place) - Number(movement.current_place),
      };
    });
  return {
    rows: [],
    series: points,
    note: points.length
      ? "Latest recorded movement per team; full match-by-match history is not stored."
      : "Rank movement history will appear as teams change places after matches.",
  };
}