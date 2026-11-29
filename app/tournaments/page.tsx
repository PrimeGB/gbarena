import { adminClient } from "../../lib/paypalServer";
import TournamentsClient from "./TournamentsClient";

export const dynamic = "force-dynamic";

type Tournament = {
  id: string;
  title: string;
  platform: string | null;
  game: string | null;
  format: string | null;
  team_size: string | null;
  starts_at: string | null;
  check_in_minutes: number | null;
  max_teams: number | null;
  is_free: boolean;
  entry_fee: number | null;
  entry_fee_credits: number;
  prize_credits: number;
  prize_per_player?: boolean;
  competition_type?: "standard" | "weekly_cup";
  prize: string | null;
  rules: string | null;
  status: string;
  registration_open: boolean;
  entry_kind: "team" | "player";
  min_players: number | null;
};

type Scope = { platform: string; category: string; game: string };

export default async function TournamentsPage({
  searchParams,
}: {
  searchParams: Promise<{ platform?: string; category?: string; game?: string }>;
}) {
  const params = await searchParams;
  const scope: Scope | null =
    params.platform && params.category && params.game
      ? { platform: params.platform, category: params.category, game: params.game }
      : null;

  let tournaments: Tournament[] = [];
  try {
    const admin = adminClient();
    const { data } = await admin
      .from("tournaments")
      .select("*")
      .in("status", ["upcoming", "live", "completed"])
      .order("starts_at", { ascending: true });
    tournaments = (data as Tournament[]) || [];
  } catch {
    tournaments = [];
  }

  return <TournamentsClient initialTournaments={tournaments} initialScope={scope} />;
}