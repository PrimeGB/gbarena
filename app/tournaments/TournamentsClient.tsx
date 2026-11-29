"use client";

import Link from "next/link";
import Image from "next/image";

import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useUser } from "../../lib/useUser";
import { gamingGameLabel } from "../../lib/gamingAccounts";
import { tournamentRegistrationOpen, tournamentSystemLabel } from "../../lib/tournamentDisplay";
import GetCreditsBox from "../components/GetCreditsBox";
import TournamentDisclaimerBox from "../components/TournamentDisclaimerBox";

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

type OwnedTeam = {
  id: string;
  name: string;
  platform: string | null;
  category: string | null;
  game: string | null;
};
type Registration = { tournament_id: string; team_id: string };
type PlayerRegistration = { tournament_id: string; player_id: string };
type TournamentScope = {
  platform: string;
  category: string;
  game: string;
};

function normalizeValue(value: string | null | undefined) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchesPlatform(value: string | null | undefined, platform: string) {
  if (!value) return true;
  const actual = normalizeValue(value);
  const expected = normalizeValue(platform);
  if (actual === expected) return true;
  if (expected === "nintendo" && actual.includes("switch")) return true;
  return actual.startsWith(expected) || expected.startsWith(actual);
}

function matchesGame(value: string | null | undefined, category: string, game: string) {
  if (!value) return false;
  const actual = normalizeValue(value);
  const canonical = normalizeValue(gamingGameLabel(category, game) || game);
  const slug = normalizeValue(game);
  const aliases = game === "modern-warfare-4" ? ["mw4", "codmw4"] : [];
  return (
    actual === canonical ||
    actual === slug ||
    actual.endsWith(canonical) ||
    aliases.includes(actual)
  );
}

function formatDate(value: string | null) {
  if (!value) return "TBD";
  return new Date(value).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatTime(value: string | null) {
  if (!value) return "TBD";
  return new Date(value).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export default function TournamentsClient({
  initialTournaments = [],
  initialScope = null,
}: {
  initialTournaments?: Tournament[];
  initialScope?: TournamentScope | null;
}) {
  return <TournamentListing initialTournaments={initialTournaments} initialScope={initialScope} />;
}

function TournamentListing({
  initialTournaments,
  initialScope,
}: {
  initialTournaments: Tournament[];
  initialScope: TournamentScope | null;
}) {
  const platformParam = initialScope?.platform || "";
  const categoryParam = initialScope?.category || "";
  const gameParam = initialScope?.game || "";
  const [tournaments, setTournaments] = useState<Tournament[]>(initialTournaments);
  const [loading, setLoading] = useState(initialTournaments.length === 0);
  const [tournamentLoadFailed, setTournamentLoadFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const { user } = useUser();
  const [teams, setTeams] = useState<OwnedTeam[]>([]);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [playerRegistrations, setPlayerRegistrations] = useState<PlayerRegistration[]>([]);
  const [pickedTeam, setPickedTeam] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ id: string; text: string; ok: boolean } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const scope: TournamentScope | null =
    platformParam && categoryParam && gameParam
      ? { platform: platformParam, category: categoryParam, game: gameParam }
      : null;
  const gameLabel = scope
    ? gamingGameLabel(scope.category, scope.game) || scope.game
    : "";

  useEffect(() => {
    const initial = setTimeout(() => setNow(Date.now()), 0);
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, []);

  async function loadRegistrations() {
    const [teamResult, playerResult] = await Promise.all([
      supabase.from("tournament_registrations").select("tournament_id, team_id"),
      supabase.from("tournament_player_registrations").select("tournament_id, player_id"),
    ]);
    if (teamResult.error || playerResult.error) {
      setMessage({ id: "", ok: false, text: `Could not load registrations: ${teamResult.error?.message || playerResult.error?.message}` });
      return;
    }
    setRegistrations((teamResult.data as Registration[]) || []);
    setPlayerRegistrations((playerResult.data as PlayerRegistration[]) || []);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      supabase.from("tournament_registrations").select("tournament_id, team_id"),
      supabase.from("tournament_player_registrations").select("tournament_id, player_id"),
    ]).then(([teamResult, playerResult]) => {
        if (!active) return;
        if (teamResult.error || playerResult.error) {
          setMessage({ id: "", ok: false, text: `Could not load registrations: ${teamResult.error?.message || playerResult.error?.message}` });
          return;
        }
        setRegistrations((teamResult.data as Registration[]) || []);
        setPlayerRegistrations((playerResult.data as PlayerRegistration[]) || []);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("teams")
      .select("id, name, platform, category, game")
      .eq("owner_id", user.id)
      .then(({ data }) => setTeams((data as OwnedTeam[]) || []));
  }, [user]);

  async function register(t: Tournament, teamId: string) {
    setBusyId(t.id);
    setMessage(null);
    const { error } = await supabase.rpc("register_team_for_tournament", {
      p_tournament_id: t.id,
      p_team_id: teamId,
    });
    setBusyId(null);
    setMessage({ id: t.id, ok: !error, text: error ? error.message : "Team registered!" });
    loadRegistrations();
  }

  async function withdraw(t: Tournament, teamId: string) {
    setBusyId(t.id);
    setMessage(null);
    const { error } = await supabase.rpc("unregister_team_from_tournament", {
      p_tournament_id: t.id,
      p_team_id: teamId,
    });
    setBusyId(null);
    setMessage({ id: t.id, ok: !error, text: error ? error.message : "Team withdrawn." });
    loadRegistrations();
  }

  async function togglePlayerRegistration(t: Tournament, registered: boolean) {
    setBusyId(t.id);
    setMessage(null);
    const { error } = await supabase.rpc(
      registered ? "unregister_player_from_tournament" : "register_player_for_tournament",
      { p_tournament_id: t.id }
    );
    setBusyId(null);
    setMessage({ id: t.id, ok: !error, text: error ? error.message : registered ? "Registration withdrawn." : "You are registered!" });
    await loadRegistrations();
  }

  useEffect(() => {
    let active = true;
    let settled = false;
    const timeout = setTimeout(() => {
      if (active && !settled) {
        setMessage({ id: "", ok: false, text: "Tournaments are taking too long to load. Please refresh the page." });
        setTournamentLoadFailed(true);
        setLoading(false);
      }
    }, 15000);
    (async () => {
      if (initialTournaments.length === 0) setLoading(true);
      const currentScope = platformParam && categoryParam && gameParam
        ? { platform: platformParam, category: categoryParam, game: gameParam }
        : null;

      const { data, error: tournamentError } = await supabase
        .from("tournaments")
        .select("*")
        .in("status", ["upcoming", "live", "completed"])
        .order("starts_at", { ascending: true });
      if (!active) return;
      settled = true;
      clearTimeout(timeout);
      if (tournamentError) {
        setMessage({ id: "", ok: false, text: `Could not load tournaments: ${tournamentError.message}` });
        setTournamentLoadFailed(true);
        setLoading(false);
        return;
      }
      setTournamentLoadFailed(false);
      const rank = (status: string) => (status === "live" ? 0 : status === "upcoming" ? 1 : 2);
      const availableTournaments = ((data as Tournament[]) || []).sort((a, b) => {
        const byStatus = rank(a.status) - rank(b.status);
        if (byStatus !== 0) return byStatus;
        const at = a.starts_at ? new Date(a.starts_at).getTime() : Number.MAX_SAFE_INTEGER;
        const bt = b.starts_at ? new Date(b.starts_at).getTime() : Number.MAX_SAFE_INTEGER;
        return a.status === "completed" ? bt - at : at - bt;
      });
      setTournaments(
        currentScope
          ? availableTournaments.filter(
              (tournament) =>
                matchesPlatform(tournament.platform, currentScope.platform) &&
                matchesGame(tournament.game, currentScope.category, currentScope.game)
            )
          : availableTournaments
      );
      setLoading(false);
    })();
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [platformParam, categoryParam, gameParam]);

  const featuredTournamentId =
    tournaments.find((tournament) => tournament.status === "live")?.id ||
    tournaments[0]?.id;

  return (
    <>
      <style>{`
        .t-page{max-width:1160px;margin:0 auto;padding:24px 18px 56px;font-family:Tahoma,Verdana,Arial,sans-serif;color:#d7e2ee;}
        .t-hero{position:relative;overflow:hidden;display:grid;grid-template-columns:minmax(0,1fr) minmax(250px,.55fr);align-items:end;gap:32px;min-height:250px;padding:clamp(28px,4vw,48px);background:linear-gradient(115deg,#112b40 0%,#0b1928 58%,#09131d 100%);border:1px solid #2a4962;border-top:3px solid #a7252c;}
        .t-hero::before{content:"";position:absolute;inset:0;background:linear-gradient(120deg,transparent 60%,rgba(105,154,188,.05) 60%,transparent 85%);pointer-events:none;}
        .t-hero-text,.t-hero-aside{position:relative;z-index:1;min-width:0;}
        .t-heading{display:flex;align-items:center;gap:18px;}
        .t-heading>div{min-width:0;}
        .t-emblem{width:76px;height:76px;object-fit:contain;flex:none;}
        .t-kicker{display:flex;align-items:center;gap:10px;color:#99b5c9;font-size:10px;font-weight:900;letter-spacing:.15em;text-transform:uppercase;}
        .t-kicker::before{content:"";width:28px;height:2px;background:#a7252c;}
        .t-hero h1{margin:14px 0 0;font-size:clamp(34px,4.5vw,52px);font-weight:900;color:#edf4f9;text-transform:uppercase;letter-spacing:-.025em;line-height:1.05;}
        .t-hero p{margin:16px 0 0;font-size:14px;line-height:1.7;color:#c5cbd2;max-width:590px;}
        .t-hero-link{display:inline-flex;align-items:center;gap:14px;margin-top:24px;padding:12px 17px;border:1px solid #537b98;background:#173c58;color:#eef6fb;font-size:11px;font-weight:900;letter-spacing:.07em;text-decoration:none;text-transform:uppercase;}
        .t-hero-link:hover{background:#205274;}
        .t-hero-aside{border-left:1px solid rgba(255,255,255,.22);padding:4px 0 4px 20px;}
        .t-hero-aside span{display:block;color:#9eb8ca;font-size:10px;font-weight:900;letter-spacing:.14em;text-transform:uppercase;}
        .t-hero-aside strong{display:block;margin-top:9px;color:#fff;font-size:21px;line-height:1.2;}
        .t-hero-aside p{margin-top:9px;font-size:12px;line-height:1.6;}
        .t-support{margin-top:32px;}
        .t-support-heading{margin:0 0 14px;color:#f4f6f8;font-size:18px;font-weight:900;}
        .t-support-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}
        .t-request-box{display:flex;align-items:center;justify-content:space-between;gap:16px;background:#101b27;border:1px solid #293d4e;padding:18px;color:#c8d8e8;}
        .t-request-box h2{margin:0 0 6px;color:#edf2f6;font-size:14px;}
        .t-request-box p{margin:0;color:#aab8c5;font-size:12px;line-height:1.55;}
        .t-request-link{flex:none;padding:10px 12px;border:1px solid #607789;color:#e4edf5;font-size:10px;font-weight:bold;text-decoration:none;text-align:center;text-transform:uppercase;}
        .t-request-link:hover{border-color:#e05a61;color:#fff;}
        .td-box{width:auto;background:#09131d;border:1px solid #263d52;border-radius:10px;padding:12px;font-size:12px;color:#c8d8e8;}
        .td-head{color:#e7edf3;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:.04em;margin-bottom:6px;}
        .td-box p{margin:0 0 8px;max-width:none;font-size:12px;}
        .td-btn{background:#3b7fc2;color:#fff;border:0;font-weight:bold;padding:8px 14px;cursor:pointer;text-transform:uppercase;font-size:11px;}
        .td-body{margin-top:10px;max-height:360px;overflow-y:auto;padding-right:4px;}
        .td-sec{margin-bottom:10px;}
        .td-sec-title{color:#eaf5ff;font-weight:bold;font-size:11px;text-transform:uppercase;margin-bottom:4px;}
        .td-sec ul{margin:0;padding-left:16px;}
        .td-sec li{font-size:11px;line-height:1.45;margin-bottom:3px;color:#9fb9cf;}
        .td-link{color:#f2c14e;font-size:11px;}
        .td-note{margin-top:8px;font-size:10px;color:#7f9ab3;font-style:italic;}
        .gc-box{width:auto;background:#09131d;border:1px solid #263d52;border-radius:10px;padding:12px;font-size:12px;color:#c8d8e8;}
        .gc-head{color:#e7edf3;font-weight:bold;text-transform:uppercase;font-size:11px;letter-spacing:.04em;margin-bottom:6px;}
        .gc-box p{margin:0 0 8px;max-width:none;font-size:12px;}
        .gc-btn{background:#285675;color:#f1f6fa;border:1px solid #4d7896;font-weight:bold;padding:8px 14px;cursor:pointer;text-transform:uppercase;font-size:11px;}
        .gc-packs{display:grid;gap:4px;margin-bottom:8px;}
        .gc-pack{display:flex;align-items:center;gap:8px;border:1px solid #16324a;padding:6px 8px;cursor:pointer;}
        .gc-pack.on{border-color:#668ba5;background:#10263a;}
        .gc-pack span{margin-left:auto;color:#c2d8e6;font-weight:bold;}
        .gc-terms{display:flex;gap:6px;font-size:10px;line-height:1.4;margin-bottom:8px;}
        .gc-terms a{color:#a9c8dc;}
        .gc-err{color:#ff8a8a;margin-top:6px;}
        .gc-ok{color:#b8d5c9;margin-top:6px;}
        .gc-note{color:#9fb9cf;font-style:italic;}
        .gc-secure{margin-top:8px;font-size:10px;color:#7f9ab3;}
        .gc-checks{display:grid;gap:2px;margin-bottom:4px;}
        .gc-agree{margin-bottom:8px;padding:8px 9px;border:1px solid #23435f;background:#06101a;}
        .gc-agree .gc-terms{margin:0;}
        .gc-more{margin-top:5px;font-size:10px;color:#9fb9cf;}
        .gc-more summary{cursor:pointer;color:#8fd0ff;font-weight:bold;list-style:none;}
        .gc-more summary::-webkit-details-marker{display:none;}
        .gc-more summary::before{content:"▸ ";}
        .gc-more[open] summary::before{content:"▾ ";}
        .gc-more ul{margin:6px 0 0;padding-left:16px;line-height:1.5;}
        .gc-more li+li{margin-top:3px;}
        .gc-more b{color:#d8e4ed;}
        .gc-more a{color:#8fd0ff;}
        .gc-terms input{flex:0 0 auto;margin-top:1px;}
        .gc-terms b{color:#d8e4ed;}
        .gc-box p.gc-small{font-size:10px;color:#9fb9cf;margin:0 0 8px;}
        .gc-actions{display:flex;gap:6px;flex-wrap:wrap;}
        .gc-btn:disabled{opacity:.5;cursor:not-allowed;}
        .gc-cancel{background:#173449;color:#fff;border:1px solid #416b88;padding:8px 12px;cursor:pointer;font-size:11px;font-weight:bold;text-transform:uppercase;}
        .gc-hint{font-size:10px;margin-top:6px;}
        .gc-steps{margin:10px 0 0;padding-left:16px;font-size:10px;color:#7f9ab3;line-height:1.5;}
        .gc-dialog{box-sizing:border-box;width:min(440px,calc(100% - 32px));margin:auto;padding:0;border:1px solid #406f91;border-radius:6px;background:#081521;color:#d7e6f2;font-family:Tahoma,Verdana,Arial,sans-serif;box-shadow:0 20px 60px #000c;}
        .gc-dialog::backdrop{background:rgba(0,0,0,.8);}
        .gc-dialog-header{padding:13px 14px;background:linear-gradient(#1b4664,#0d2639);border-bottom:1px solid #315b79;color:#e5c573;font-size:11px;font-weight:900;letter-spacing:.7px;text-transform:uppercase;}
        .gc-dialog-body{padding:24px;text-align:center;}
        .gc-dialog-icon{display:grid;place-items:center;width:44px;height:44px;margin:0 auto 14px;border:1px solid #4b9b76;border-radius:50%;background:#12372b;color:#8ce5b4;font-size:22px;font-weight:bold;}
        .gc-dialog-body h2{margin:0 0 10px;color:#fff;font-size:20px;}
        .gc-dialog-body p{margin:0 0 12px;color:#bcd0df;font-size:13px;line-height:1.6;}
        .gc-dialog-body p b{color:#fff;}
        .gc-dialog-body p.gc-dialog-warn{padding:10px 12px;border:1px solid #8e6b2e;background:#2a2112;color:#f3dca6;text-align:left;font-size:12px;}
        .gc-dialog-ok{min-height:42px;padding:0 28px;border:1px solid #4d7896;background:#285675;color:#f1f6fa;font:bold 12px Tahoma,Verdana,Arial,sans-serif;cursor:pointer;}
        .t-panel{overflow:hidden;margin-top:30px;}
        .t-title{display:flex;align-items:center;gap:12px;padding:0 0 14px;border-bottom:1px solid #354450;font-size:12px;font-weight:900;color:#edf2f6;text-transform:uppercase;letter-spacing:.12em;}
        .t-title::before{content:"";width:4px;height:19px;background:#a7252c;}
        .t-empty{padding:52px 24px;text-align:center;font-size:13px;color:#aebdca;line-height:1.7;background:linear-gradient(145deg,#101d29,#09131d);border-bottom:1px solid #26394b;}
        .t-empty strong{display:block;color:#f4f7f9;font-size:21px;letter-spacing:-.02em;margin-bottom:9px;}
        .t-empty-copy{max-width:570px;margin:0 auto;}
        .t-empty-note{display:block;margin-top:12px;color:#9db6c8;font-weight:bold;}
        .t-empty .t-all-link{display:block;width:max-content;max-width:100%;margin:16px auto 0;padding:9px 14px;border:1px solid #566779;border-radius:999px;color:#d7e2ee;font-size:11px;font-weight:bold;text-decoration:none;}
        .t-empty .t-all-link:hover{background:#172331;color:#fff;}
        .t-list{padding:16px 0 0;display:grid;gap:12px;}
        .t-card{background:linear-gradient(150deg,#111e2a,#0a131d);border:1px solid #344556;overflow:hidden;}
        .t-card.featured{border-color:#496b83;}
        .t-card.live{border-color:#8e4147;}
        .t-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#101b27;border-bottom:1px solid #26394b;padding:14px 16px;}
        .t-card.featured .t-head,.t-card.live .t-head{background:#142536;border-bottom-color:#344b5e;}
        .t-name{font-size:16px;font-weight:900;color:#e7f0f7;text-transform:uppercase;letter-spacing:.3px;}
        .t-badges{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
        .t-cup-label{display:inline-block;margin-left:9px;padding:4px 7px;border:1px solid #536a7b;border-radius:999px;color:#cadbe7;font-size:9px;vertical-align:middle;letter-spacing:.05em;}
        .t-badge{font-size:10px;font-weight:bold;padding:3px 10px;border:1px solid;border-radius:999px;text-transform:uppercase;}
        .t-badge.featured{background:#243a4b;border-color:#526d80;color:#dce9f2;}
        .t-badge.free{background:#1b302c;border-color:#49685e;color:#b8d5c9;}
        .t-badge.paid{background:#302b20;border-color:#73654a;color:#ded0aa;}
        .t-badge.live{background:#49272b;border-color:#855056;color:#f2d8d9;margin-right:6px;}
        .t-badge.status-upcoming{background:#1b302c;border-color:#49685e;color:#b8d5c9;}
        .t-badge.status-live{background:#49272b;border-color:#855056;color:#f2d8d9;}
        .t-badge.status-completed{background:#1b2330;border-color:#4a5a6b;color:#c3d0dc;}
        .t-badge.status-scheduled{background:#302b20;border-color:#73654a;color:#ded0aa;}
        .t-badge.crossplay{background:#1c3038;border-color:#4c6c78;color:#c4dbe3;}
        .t-badge.system-only{background:#34282a;border-color:#765256;color:#e2cacc;}
        .t-meta{display:flex;flex-wrap:wrap;gap:8px;padding:14px 16px 4px;}
        .t-meta span{background:#101d29;border:1px solid #26394b;border-radius:999px;padding:6px 12px;font-size:12px;color:#d7e2ee;}
        .t-stats{display:grid;grid-template-columns:1.6fr 1fr 1fr 1fr;gap:10px;padding:12px 16px;}
        .t-stat{background:#0a1a2a;border:1px solid #16324a;border-radius:8px;padding:10px 12px;}
        .t-stat span{display:block;font-size:10px;color:#8fb0cc;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px;}
        .t-stat b{font-size:14px;color:#eaf5ff;}
        .t-stat.prize{border-color:#465969;background:#112331;}
        .t-stat.prize b{color:#e1eaf0;font-size:16px;}
        .t-bar{height:5px;border-radius:999px;background:#16324a;margin-top:8px;overflow:hidden;}
        .t-bar i{display:block;height:100%;background:#608eaa;}
        .t-actions{padding:12px 16px 16px;display:flex;gap:10px;flex-wrap:wrap;justify-content:space-between;align-items:center;border-top:1px solid #223447;}
        .t-actions-left,.t-actions-right{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
        .t-btn{background:#285675;border:1px solid #4d7896;border-radius:999px;color:#f1f6fa;font-size:11px;font-weight:800;text-transform:uppercase;padding:9px 18px;cursor:pointer;}
        .t-btn:hover{filter:brightness(1.1);}
        .t-btn.ghost{background:transparent;border-color:#526477;color:#d7e2ee;}
        .t-btn.ghost:hover{background:#172331;}
        .t-btn.off{opacity:.55;cursor:not-allowed;background:#1a2a3a;border-color:#2a4560;color:#9fb9cf;}
        a.t-btn{text-decoration:none;display:inline-block;}
        .t-select{background:#07111b;border:1px solid #2a4560;border-radius:999px;color:#eaf5ff;padding:8px 12px;font-size:12px;}
        .t-msg{margin:0 16px 12px;padding:8px 12px;font-size:12px;border:1px solid;border-radius:6px;}
        .t-msg.ok{background:#1b302c;border-color:#49685e;color:#b8d5c9;}
        .t-msg.err{background:#3a0a0a;border-color:#c40000;color:#ffb3b3;}
        .t-rules{border-top:1px solid #16324a;padding:12px;font-size:12px;line-height:1.6;white-space:pre-wrap;color:#d7e2ee;}
        .t-rules h4{color:#d7e5ef;font-size:11px;text-transform:uppercase;margin-bottom:6px;}
        @media(max-width:768px){
          .t-stats{grid-template-columns:repeat(2,minmax(0,1fr));}
          .t-hero{grid-template-columns:minmax(0,1fr);gap:24px;min-height:0;}
          .t-actions{flex-direction:column;align-items:stretch;}
        }
        @media(max-width:560px){
          .t-page{padding:14px 12px 36px;}
          .t-support-grid{grid-template-columns:minmax(0,1fr);}
          .t-hero{padding:28px 22px;}
          .t-heading{gap:12px;}
          .t-emblem{width:42px;height:42px;}
          .t-hero h1{font-size:clamp(25px,7vw,32px);}
          .t-empty{padding:38px 18px;}
          .t-request-box{flex-direction:column;align-items:stretch;gap:12px;padding:14px;}
          .t-request-box h2{font-size:12px;}
          .t-request-box p{font-size:12px;}
          .t-request-link{min-height:44px;display:flex;align-items:center;justify-content:center;padding:0 12px;font-size:11px;}
          .t-stats{grid-template-columns:minmax(0,1fr);}
          .t-name{font-size:14px;}
          .t-meta{padding:12px 12px 2px;}
          .t-stats,.t-actions{padding-left:12px;padding-right:12px;}
        }
      `}</style>

      <div className="t-page">
        <section className="t-hero">
          <div className="t-hero-text">
            <div className="t-heading">
              <Image className="t-emblem" src="/logo-emblem.png" alt="" width={76} height={76} />
              <div>
                <div className="t-kicker">GameBattles competition</div>
                <h1>{scope ? `${gameLabel} Tournaments` : "Tournaments"}</h1>
              </div>
            </div>
            <p>
              {scope
                ? `Your home for ${gameLabel} tournament competition. Find event details, rules and registration here when tournaments are posted.`
                : "Your home for tournament competition. Find event details, rules and registration here when tournaments are posted."}
            </p>
            <a className="t-hero-link" href="#tournament-events">View tournaments <span aria-hidden="true">→</span></a>
          </div>
          <div className="t-hero-aside">
            <span>Stay in the loop</span>
            <strong>Be ready for the next event.</strong>
            <p>A site-wide email will let everyone know when our next tournament is posted.</p>
          </div>
        </section>

        <section className="t-panel t-events" id="tournament-events" aria-label="Tournament listings">
          <div className="t-title">
            {scope ? `${scope.platform} · ${gameLabel} Events` : "Live, Upcoming & Completed Tournaments"}
          </div>
          {message?.id === "" && <div className="t-msg err" role="alert">{message.text}</div>}

          {loading ? (
            <div className="t-empty">Loading tournaments...</div>
          ) : tournamentLoadFailed && tournaments.length === 0 ? null
          : tournaments.length === 0 ? (
            <div className="t-empty">
              <strong>
                {scope ? `No ${gameLabel} tournaments posted yet` : "The next event starts here"}
              </strong>
              <div className="t-empty-copy">
                {scope
                  ? `There are no ${gameLabel} tournaments posted for ${scope.platform} right now.`
                  : "No tournaments are posted right now. Event details, rules and registration will appear here when the next tournament is announced."}
                <span className="t-empty-note">Tournaments are crossplay unless marked system-only.</span>
              </div>
              {scope && (
                <Link className="t-all-link" href="/tournaments">
                  Click here to see all tournaments
                </Link>
              )}
            </div>
          ) : (
            <div className="t-list">
              {tournaments.map((t) => {
                const credits = t.entry_fee_credits || 0;
                const free = credits > 0 || t.is_free || !t.entry_fee;
                const featured = t.id === featuredTournamentId;
                const open = openId === t.id;
                const regs = registrations.filter((r) => r.tournament_id === t.id);
                const playerRegs = playerRegistrations.filter((r) => r.tournament_id === t.id);
                const isPlayerEvent = t.entry_kind === "player";
                const eligible = teams.filter((tm) => {
                  const samePlatform = !t.platform || matchesPlatform(tm.platform, t.platform);
                  const sameGame = !t.game || matchesGame(t.game, tm.category || "", tm.game || "");
                  const sameScope = !scope || (
                    tm.category === scope.category &&
                    matchesPlatform(tm.platform, scope.platform) &&
                    matchesGame(tm.game, scope.category, scope.game)
                  );
                  return samePlatform && sameGame && sameScope;
                });
                const myReg = regs.find((r) => teams.some((tm) => tm.id === r.team_id));
                const entryCount = isPlayerEvent ? playerRegs.length : regs.length;
                const myPlayerReg = playerRegs.some((r) => r.player_id === user?.id);
                const full = t.max_teams != null && entryCount >= t.max_teams;
                const picked = pickedTeam[t.id] || eligible[0]?.id || "";
                const registrationOpen = tournamentRegistrationOpen(t, now);
                const statusLabel =
                  t.status === "completed"
                    ? "Completed"
                    : t.status === "live"
                      ? "Live"
                      : t.status === "upcoming"
                        ? registrationOpen ? "Registration open" : "Registration closed"
                        : "Scheduled";
                return (
                  <div
                    key={t.id}
                    className={`t-card ${featured ? "featured" : ""} ${t.status === "live" ? "live" : ""}`}
                  >
                    <div className="t-head">
                      <div className="t-name">
                        {t.title}
                        {t.competition_type === "weekly_cup" && (
                          <span className="t-cup-label">Weekly Community Cup</span>
                        )}
                      </div>
                      <div className="t-badges">
                        {featured && t.status !== "live" && (
                          <span className="t-badge featured">Featured</span>
                        )}
                        <span className={`t-badge status-${t.status === "upcoming" && !registrationOpen ? "closed" : t.status}`}>{statusLabel}</span>
                        <span className={`t-badge ${free ? "free" : "paid"}`}>
                          {credits > 0
                            ? `Entry ${credits.toLocaleString()} credits`
                            : free
                              ? "Free Entry"
                              : `Entry $${Number(t.entry_fee).toFixed(2)}`}
                        </span>
                        <span className={`t-badge ${t.platform ? "system-only" : "crossplay"}`}>
                          {tournamentSystemLabel(t.platform)}
                        </span>
                      </div>
                    </div>

                    <div className="t-meta">
                      <span>{t.starts_at ? `${formatDate(t.starts_at)} · ${formatTime(t.starts_at)}` : "Date & time TBA"}</span>
                      <span>{t.game || "Game TBA"}</span>
                      <span>{tournamentSystemLabel(t.platform)}</span>
                      <span>{[t.format, t.team_size].filter(Boolean).join(" · ") || "Format TBA"}</span>
                    </div>

                    <div className="t-stats">
                      <div className="t-stat prize">
                        <span>Prize</span>
                        <b>
                          {[t.prize_credits > 0 ? `${t.prize_credits.toLocaleString()} credits${t.prize_per_player ? " each" : ""}` : "", t.prize || ""]
                            .filter(Boolean)
                            .join(" + ") || "TBA"}
                        </b>
                      </div>
                      <div className="t-stat">
                        <span>{isPlayerEvent ? "Players" : "Teams"}</span>
                        <b>
                          {entryCount} / {t.max_teams ?? "∞"}
                        </b>
                        {isPlayerEvent && t.min_players && <small>Minimum {t.min_players} players</small>}
                        {t.max_teams ? (
                          <div className="t-bar">
                            <i style={{ width: `${Math.min(100, (entryCount / t.max_teams) * 100)}%` }} />
                          </div>
                        ) : null}
                      </div>
                      <div className="t-stat">
                        <span>Entry</span>
                        <b>{credits > 0 ? `${credits.toLocaleString()} credits` : free ? "Free" : `$${Number(t.entry_fee).toFixed(2)}`}</b>
                      </div>
                      <div className="t-stat">
                        <span>{isPlayerEvent ? "Start" : "Check-in"}</span>
                        <b>{isPlayerEvent ? (t.starts_at ? formatDate(t.starts_at) : "Date TBD") : `${t.check_in_minutes ?? 30} min before`}</b>
                      </div>
                    </div>

                    <div className="t-actions">
                      <div className="t-actions-left">
                        <button
                          className="t-btn ghost"
                          onClick={() => setOpenId(open ? null : t.id)}
                        >
                          {open ? "Hide Rules" : "View Rules"}
                        </button>
                        <Link
                          className="t-btn ghost"
                          href={
                            scope
                              ? `/tournaments/${t.id}?returnTo=${encodeURIComponent(`/tournaments?platform=${scope.platform}&category=${scope.category}&game=${scope.game}`)}`
                              : `/tournaments/${t.id}`
                          }
                        >
                          View Bracket
                        </Link>
                      </div>
                      <div className="t-actions-right">
                      {t.status === "upcoming" && user && isPlayerEvent && myPlayerReg ? (
                        <button className="t-btn" disabled={busyId === t.id} onClick={() => togglePlayerRegistration(t, true)}>
                          Registered - Withdraw
                        </button>
                      ) : t.status === "upcoming" && user && !isPlayerEvent && myReg ? (
                        <button className="t-btn" disabled={busyId === t.id} onClick={() => withdraw(t, myReg.team_id)}>
                          Registered - Withdraw
                        </button>
                      ) : !registrationOpen ? (
                        <button className="t-btn off" disabled>
                          Registration Closed
                        </button>
                      ) : !free ? (
                        <button className="t-btn off" disabled>
                          Paid Entry - Online Registration Coming Soon
                        </button>
                      ) : !user ? (
                        <Link className="t-btn" href="/login">
                          Sign In To Register
                        </Link>
                      ) : isPlayerEvent ? (
                        <button className={`t-btn ${full && !myPlayerReg ? "off" : ""}`} disabled={busyId === t.id || (full && !myPlayerReg)}
                          onClick={() => togglePlayerRegistration(t, myPlayerReg)}>
                          {myPlayerReg ? "Registered - Withdraw" : full ? "Tournament Full" : "Register Player"}
                        </button>
                      ) : eligible.length === 0 ? (
                        <button className="t-btn off" disabled>
                          You need a team you own{t.platform ? ` on ${t.platform}` : ""}
                        </button>
                      ) : full ? (
                        <button className="t-btn off" disabled>
                          Tournament Full
                        </button>
                      ) : (
                        <>
                          <select
                            className="t-select"
                            value={picked}
                            onChange={(e) =>
                              setPickedTeam((p) => ({ ...p, [t.id]: e.target.value }))
                            }
                          >
                            {eligible.map((tm) => (
                              <option key={tm.id} value={tm.id}>
                                {tm.name}
                              </option>
                            ))}
                          </select>
                          <button
                            className="t-btn"
                            disabled={busyId === t.id || !picked}
                            onClick={() => register(t, picked)}
                          >
                            Register Team
                          </button>
                        </>
                      )}
                      </div>
                    </div>
                    {message?.id === t.id && (
                      <div className={`t-msg ${message.ok ? "ok" : "err"}`}>
                        {message.text}
                      </div>
                    )}

                    {open && (
                      <div className="t-rules">
                        <h4>Tournament Rules</h4>
                        {t.rules || "Rules will be posted before the tournament starts."}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="t-support" aria-labelledby="t-support-title">
          <h2 className="t-support-heading" id="t-support-title">Explore more</h2>
          <div className="t-support-grid">
            <section className="t-request-box">
              <div><h2>Have a tournament idea?</h2><p>Send us your game, player count and format for review.</p></div>
              <Link className="t-request-link" href="/tournaments/request">Submit a request</Link>
            </section>
            <section className="t-request-box">
              <div><h2>Compete in the current season</h2><p>See ladder standings, the season countdown and champions.</p></div>
              <Link className="t-request-link" href="/seasons">Season Hub</Link>
            </section>
            <GetCreditsBox />
            <TournamentDisclaimerBox />
          </div>
        </section>
      </div>
    </>
  );
}
