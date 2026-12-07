"use client";

import Link from "next/link";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useUser } from "../../../lib/useUser";
import { supabase } from "../../../lib/supabase";
import SiteNav from "../../components/SiteNav";
import TeamTabs from "../../components/TeamTabs";
import FollowButton from "../../components/FollowButton";
import TeamStreams from "../../components/TeamStreams";
import TeamDisbandDialog from "../../components/TeamDisbandDialog";
import { ladderGameImage, ladderPlatformLabel } from "../../../lib/ladderCatalog";
import { rankedLadderTeams } from "../../../lib/ladderStandings";
import { matchListDate } from "../../../lib/matchTiming";
import { rapidRoyalDisplayName } from "../../../lib/rapidRoyal";

type TeamRole = "leader" | "co-leader" | "captain" | "member";

type Player = {
  id: number;
  username: string;
  rank: string;
  record: string;
};

type TeamData = {
  id: string;
  name: string | null;
  tag: string | null;
  platform: string | null;
  category: string | null;
  game: string | null;
  ladder: string | null;
  owner_id: string | null;
  created_at: string | null;
  founder_id: string | null;
  logo_url: string | null;
  avatar_url: string | null;
  wins: number | null;
  losses: number | null;
  current_win_streak: number;
  best_win_streak: number;
  xp: number | null;
  rating_points: number | null;
};

type TeamMatch = {
  id: string;
  posting_team_id: string | null;
  accepting_team_id: string | null;
  game_mode: string | null;
  players: string | null;
  match_time: string | null;
  best_of: string | null;
  status: string | null;
  winning_team_id?: string | null;
  losing_team_id?: string | null;
  created_at: string | null;
  completed_at: string | null;
};

type TeamNameMap = {
  [key: string]: string;
};

type RosterMember = {
  user_id: string;
  role: string | null;
  username: string;
  joined_at: string | null;
  gb_rank_points: number;
  gb_wins: number;
  gb_losses: number;
  gb_place: number | null;
  eligibility: "green" | "yellow" | "purple" | "red";
};

type TeamMemberRow = {
  user_id: string;
  role: string | null;
  created_at: string | null;
  status?: string | null;
  invite_status?: string | null;
  can_play?: boolean | null;
};

type RosterProfile = Record<string, unknown> & {
  id?: string;
  username?: string | null;
  gb_rank_points?: number | null;
  gb_wins?: number | null;
  gb_losses?: number | null;
};

function prettyText(value: string | null | undefined) {
  if (!value) return "";
  value = rapidRoyalDisplayName(value);
  if (value === "mw2") return "Modern Warfare 2 (2009)";
  if (value === "modern-warfare-4") return "Modern Warfare (2019)";
  if (value === "modern-warfare-ii") return "Modern Warfare II (2022)";
  if (value === "modern-warfare-iii") return "Modern Warfare III (2023)";
  if (value === "black-ops-6") return "Black Ops 6";
  if (value === "battlefield-6") return "Battlefield 6";
  if (value === "battlefield-2042") return "Battlefield 2042";
  if (value === "battlefield-v") return "Battlefield V";
  if (value === "battlefield-1") return "Battlefield 1";

  return value
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function normalizeRole(value: string | null | undefined): TeamRole {
  const clean = String(value || "").toLowerCase();

  if (clean === "leader") return "leader";
  if (clean === "co-leader") return "co-leader";
  if (clean === "captain") return "captain";

  return "member";
}

function getMatchTimeMs(match: TeamMatch) {
  const rawTime = match.match_time || match.created_at;
  if (!rawTime) return 0;

  const parsed = new Date(rawTime).getTime();
  if (Number.isNaN(parsed)) return 0;

  return parsed;
}

function resultText(match: TeamMatch, teamId: string) {
  const status = String(match.status || "").toLowerCase();

  if (status === "completed") {
    if (match.winning_team_id && String(match.winning_team_id) === String(teamId)) return "W";
    if (match.losing_team_id && String(match.losing_team_id) === String(teamId)) return "L";
    return "W/L";
  }

  if (status === "disputed") return "Disputed";

  const matchTime = getMatchTimeMs(match);
  if (matchTime && Date.now() >= matchTime) return "Playing";

  return "Upcoming";
}

function resultClass(match: TeamMatch, teamId: string) {
  const result = resultText(match, teamId);

  if (result === "W") return "result-win";
  if (result === "L") return "result-loss";
  if (result === "Disputed") return "result-dispute";
  if (result === "Playing") return "result-playing";

  return "result-upcoming";
}

function memberSince(value: string | null) {
  if (!value) return "—";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString();
}

function ordinal(value: number | null | undefined) {
  const num = Number(value || 0);
  if (!num) return "Unranked";

  const lastTwo = num % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return `${num}th`;

  const last = num % 10;
  if (last === 1) return `${num}st`;
  if (last === 2) return `${num}nd`;
  if (last === 3) return `${num}rd`;

  return `${num}th`;
}

function stableTeamNumber(teamId: string) {
  let hash = 0;

  for (let i = 0; i < teamId.length; i += 1) {
    hash = (hash * 31 + teamId.charCodeAt(i)) % 900000;
  }

  return String(hash + 100000);
}

function eligibilityStatus(member: TeamMemberRow, hasGamingId: boolean): "green" | "yellow" | "purple" | "red" {
  const status = String(member?.status || member?.invite_status || "").toLowerCase();

  if (member?.can_play === false || status === "ineligible" || status === "banned" || status === "suspended") {
    return "red";
  }

  if (["pending", "invited", "awaiting"].includes(status)) {
    return "yellow";
  }

  return hasGamingId ? "green" : "purple";
}

export default function TeamPage() {
  const params = useParams();
  const router = useRouter();
  const { user } = useUser();
  const teamId = String(params?.teamId || "");

  const [team, setTeam] = useState<TeamData | null>(null);
  const [viewerRole, setViewerRole] = useState<TeamRole>("member");
  const [viewerIsMember, setViewerIsMember] = useState(false);
  const [loading, setLoading] = useState(true);
  const [disbandOpen, setDisbandOpen] = useState(false);
  const [playerSearch, setPlayerSearch] = useState("");
  const [teamMatches, setTeamMatches] = useState<TeamMatch[]>([]);
  const [matchGtState, setMatchGtState] = useState<{ key: string; ids: Record<string, string[]>; error: string }>({ key: "", ids: {}, error: "" });
  const [teamNames, setTeamNames] = useState<TeamNameMap>({});
  const [matchesError, setMatchesError] = useState("");
  const [teamPlace, setTeamPlace] = useState<number | null>(null);
  const [teamRankError, setTeamRankError] = useState("");
  const [rankMovement, setRankMovement] = useState<number | null>(null);
  const [rosterMembers, setRosterMembers] = useState<RosterMember[]>([]);
  const [rosterError, setRosterError] = useState("");
  const [teamFollowers, setTeamFollowers] = useState<number | null>(null);
  const [teamFollowError, setTeamFollowError] = useState("");
  const [founder, setFounder] = useState<{ id: string; username: string | null } | null>(null);
  const [foundingError, setFoundingError] = useState("");
  const [teamLoadError, setTeamLoadError] = useState("");

  const canEditTeamProfile = viewerRole === "leader";
  const canEditRoster = viewerRole === "leader" || viewerRole === "co-leader";
  const canCreateMatch = viewerRole === "leader" || viewerRole === "co-leader" || viewerRole === "captain";
  const isLeader = viewerRole === "leader";
  const matchGtKey = JSON.stringify([user?.id, teamId, viewerIsMember, teamMatches.map((match) => match.id)]);
  const matchGts = matchGtState.key === matchGtKey ? matchGtState.ids : {};
  const matchGtError = matchGtState.key === matchGtKey ? matchGtState.error : "";

  useEffect(() => {
    let active = true;
    if (!user?.id || !viewerIsMember || !teamMatches.length) return;
    async function loadMatchGts() {
      const entries = await Promise.all(teamMatches.map(async (match) => {
        const { data, error } = await supabase.rpc("gb_match_participant_identities", { p_match_id: match.id });
        if (error) throw new Error(error.message);
        const rows = (data || []) as { account_id_at_match: string | null }[];
        return [match.id, rows.map((row) => row.account_id_at_match?.trim() || "GT unavailable")] as const;
      }));
      if (active) setMatchGtState({ key: matchGtKey, ids: Object.fromEntries(entries), error: "" });
    }
    void loadMatchGts().catch((error: unknown) => {
      if (active) setMatchGtState({ key: matchGtKey, ids: {}, error: error instanceof Error ? error.message : "Could not load match GTs." });
    });
    return () => { active = false; };
  }, [matchGtKey, teamMatches, user?.id, viewerIsMember]);

  const teamName = team?.name || "Team Name";
  const teamTag = team?.tag || "TAG";
  const platformName = prettyText(team?.platform || "xbox");
  const gameName = prettyText(team?.game || "modern-warfare-4");
  const coverImage =
    team?.category && team.game
      ? ladderGameImage(team.category, team.game)
      : null;
  const ladderName = prettyText(team?.ladder || "team") + " Ladder";
  const systemName = team?.platform
    ? ladderPlatformLabel(team.platform) || prettyText(team.platform)
    : null;
  const teamPublicId = stableTeamNumber(team?.id || teamId);

  const ladderUrl = `/ladders/${team?.platform || "xbox"}/${team?.category || "call-of-duty"}/${team?.game || "modern-warfare-4"}/${team?.ladder || "team"}/rankings`;
  const rulesUrl = `/ladders/${team?.platform || "xbox"}/${team?.category || "call-of-duty"}/${team?.game || "modern-warfare-4"}/${team?.ladder || "team"}/rules`;

  // Sort upcoming & playing matches to the top, while keeping recent matches listed below them
  const visibleMatches = useMemo(() => {
    return [...teamMatches].sort((a, b) => {
      const aStat = resultText(a, teamId);
      const bStat = resultText(b, teamId);
      const aIsLive = aStat === "Upcoming" || aStat === "Playing" ? 1 : 0;
      const bIsLive = bStat === "Upcoming" || bStat === "Playing" ? 1 : 0;
      if (aIsLive !== bIsLive) return bIsLive - aIsLive;
      const aTime = getMatchTimeMs(a);
      const bTime = getMatchTimeMs(b);
      if (!aTime || !bTime) return bTime - aTime;
      return aIsLive ? aTime - bTime : bTime - aTime;
    }).slice(0, 20);
  }, [teamMatches, teamId]);

  const teamWins = Number(team?.wins || 0);
  const teamLosses = Number(team?.losses || 0);
  const teamStreak = team?.current_win_streak ?? 0;
  const teamBestStreak = team?.best_win_streak ?? 0;
  const hasPlayedMatch = teamWins + teamLosses > 0;
  const teamXp = hasPlayedMatch ? Number(team?.xp ?? 0) : 0;
  const teamRatingPoints = Number(team?.rating_points ?? 100);
  const teamLevel = Math.max(1, Math.floor(teamRatingPoints / 100));
  const cleanTeamPlace = teamRankError ? "Unavailable" : ordinal(teamPlace);

  const players: Player[] = [
    { id: 1, username: "Prime", rank: "Free Agent", record: "0-0" },
    { id: 2, username: "ShadowShot", rank: "Free Agent", record: "0-0" },
    { id: 3, username: "ClutchKing", rank: "Free Agent", record: "0-0" },
    { id: 4, username: "RetroSniper", rank: "Free Agent", record: "0-0" },
    { id: 5, username: "GBLegend", rank: "Free Agent", record: "0-0" },
  ];

  const filteredPlayers = useMemo(() => {
    const clean = playerSearch.trim().toLowerCase();
    if (!clean) return players;

    return players.filter((player) => player.username.toLowerCase().includes(clean));
  }, [playerSearch]);

  function getOpponentName(match: TeamMatch) {
    const opponentId =
      String(match.posting_team_id) === String(teamId)
        ? match.accepting_team_id
        : match.posting_team_id;

    if (!opponentId) return "Opponent TBD";

    return teamNames[opponentId] || "Opponent";
  }

  useEffect(() => {
    async function loadTeamPage() {
      if (!teamId) return;

      setLoading(true);
      setViewerRole("member");
      setViewerIsMember(false);
      setFounder(null);
      setFoundingError("");
      setTeamLoadError("");

      const { data: teamData, error: teamError } = await supabase
        .from("teams")
        .select(
          "id, name, tag, platform, category, game, ladder, owner_id, created_at, founder_id, logo_url, avatar_url, wins, losses, current_win_streak, best_win_streak, xp, rating_points"
        )
        .eq("id", teamId)
        .single();

      if (teamError) {
        setTeamLoadError(`Team could not be loaded: ${teamError.message}`);
        setLoading(false);
        return;
      }

      if (teamData) {
        setTeam(teamData as TeamData);
        if (teamData.founder_id) {
          const { data: founderProfile, error: founderError } = await supabase
            .from("profiles").select("id,username").eq("id", teamData.founder_id).maybeSingle();
          if (founderError) setFoundingError(`Founding account could not be loaded: ${founderError.message}`);
          else setFounder(founderProfile);
        }
        const { data: followData, error: followError } = await supabase.rpc(
          "gb_community_follow_counts",
          { p_target_type: "team", p_target_id: teamId }
        );
        if (followError) {
          setTeamFollowers(null);
          setTeamFollowError(followError.message);
        } else {
          const counts = Array.isArray(followData) ? followData[0] : followData;
          setTeamFollowers(counts ? Number(counts.followers_count) : 0);
          setTeamFollowError("");
        }
      }

      if (teamData?.platform && teamData.category && teamData.game && teamData.ladder) {
        try {
          const [rankedTeams, movement] = await Promise.all([
            rankedLadderTeams(teamData.category, teamData.game, teamData.ladder, teamData.platform),
            supabase.from("team_match_rank_movement").select("previous_place,current_place")
              .eq("team_id", teamId).maybeSingle(),
          ]);
          if (movement.error) throw new Error("Could not load rank movement: " + movement.error.message);
          const placeIndex = rankedTeams.findIndex((rankedTeam) => rankedTeam.id === teamId);
          setTeamPlace(placeIndex >= 0 ? placeIndex + 1 : null);
          setRankMovement(movement.data?.previous_place != null && movement.data?.current_place != null
            ? movement.data.previous_place - movement.data.current_place : null);
          setTeamRankError("");
        } catch (reason) {
          setTeamPlace(null);
          setRankMovement(null);
          setTeamRankError(reason instanceof Error ? reason.message : "Could not load ladder rank.");
        }
      }

      const { data: memberRows } = await supabase
        .from("team_members")
        .select("*")
        .eq("team_id", teamId);

      const members = (memberRows || []) as TeamMemberRow[];
      const memberUserIds = members
        .map((member) => member.user_id)
        .filter(Boolean) as string[];

      const profileMap: Record<string, RosterProfile> = {};
      const rankMap: Record<string, number> = {};

      if (memberUserIds.length > 0) {
        const { data: memberProfiles } = await supabase
          .from("profiles")
          .select(
            "id, username, gb_rank_points, gb_wins, gb_losses"
          )
          .in("id", memberUserIds);

        (memberProfiles || []).forEach((profile) => {
          profileMap[profile.id] = profile;
        });

        const { data: rankedProfiles } = await supabase
          .from("profiles")
          .select("id, gb_rank_points, gb_wins, gb_losses")
          .gt("gb_rank_points", 0)
          .order("gb_rank_points", { ascending: false })
          .order("gb_wins", { ascending: false })
          .order("gb_losses", { ascending: true });

        (rankedProfiles || []).forEach((profile, index: number) => {
          rankMap[profile.id] = index + 1;
        });
      }

      const { data: identityRows, error: identitiesError } = await supabase.rpc("gb_team_roster_identities", { p_team_id: teamId });
      setRosterError(identitiesError ? `Roster identities could not be loaded: ${identitiesError.message}` : "");
      const identities = new Map<string, { display_name: string; has_gaming_id: boolean }>(
        (identityRows || []).map((row: { user_id: string; display_name: string; has_gaming_id: boolean }) => [row.user_id, row]),
      );

      const loadedRoster = members.filter((member) => identities.has(String(member.user_id))).map((member) => {
        const profile = profileMap[member.user_id] || {};
        const identity = identities.get(String(member.user_id));
        const username = identity?.display_name || profile.username || "Player";
        const hasGamingId = identity?.has_gaming_id === true;

        return {
          user_id: member.user_id,
          role: member.role || "member",
          username,
          joined_at: member.created_at || null,
          gb_rank_points: Number(profile.gb_rank_points || 0),
          gb_wins: Number(profile.gb_wins || 0),
          gb_losses: Number(profile.gb_losses || 0),
          gb_place: rankMap[member.user_id] || null,
          eligibility: eligibilityStatus(member, hasGamingId),
        } as RosterMember;
      });

      setRosterMembers(loadedRoster);

      const { data: matchesData, error: matchesError } = await supabase
        .from("matches")
        .select(
          "id, posting_team_id, accepting_team_id, game_mode, players, match_time, best_of, status, winning_team_id, losing_team_id, created_at, completed_at"
        )
        .or(`posting_team_id.eq.${teamId},accepting_team_id.eq.${teamId}`)
        .order("created_at", { ascending: false })
        .limit(20);

      if (!matchesError) {
        setMatchesError("");
        const loadedMatches = (matchesData || []) as TeamMatch[];
        setTeamMatches(loadedMatches);

        const opponentIds = loadedMatches
          .map((match) =>
            String(match.posting_team_id) === String(teamId)
              ? match.accepting_team_id
              : match.posting_team_id
          )
          .filter(Boolean) as string[];

        if (opponentIds.length > 0) {
          const { data: opponentTeams } = await supabase
            .from("teams")
            .select("id, name")
            .in("id", opponentIds);

          const nameMap: TeamNameMap = {};

          (opponentTeams || []).forEach((opponent) => {
            nameMap[opponent.id] = opponent.name || "Opponent";
          });

          setTeamNames(nameMap);
        }
      } else {
        setTeamMatches([]);
        setMatchesError("Matches could not be loaded: " + matchesError.message);
      }

      if (user?.id) {
        const { data: memberData } = await supabase
          .from("team_members")
          .select("role")
          .eq("team_id", teamId)
          .eq("user_id", user.id)
          .maybeSingle();

        if (memberData?.role) {
          setViewerRole(normalizeRole(memberData.role));
        }

        if (memberData) {
          setViewerIsMember(true);
        }

        if (teamData?.owner_id && String(teamData.owner_id) === String(user.id)) {
          setViewerRole("leader");
          setViewerIsMember(true);
        }
      }

      setLoading(false);
    }

    loadTeamPage();
  }, [teamId, user]);

  useEffect(() => {
    if (loading) return;

    const sectionId = window.location.hash.slice(1);
    if (sectionId !== "roster" && sectionId !== "matches") return;

    document.getElementById(sectionId)?.scrollIntoView({ block: "start" });
  }, [loading]);

  async function handleLeave() {
    if (!teamId || !user?.id || !viewerIsMember || isLeader) return;

    if (!confirm("Leave this team?")) return;

    const { error } = await supabase
      .from("team_members")
      .delete()
      .eq("team_id", teamId)
      .eq("user_id", user.id);

    if (error) {
      alert("Could not leave team: " + error.message);
      return;
    }

    router.push("/profile/teams");
  }

  return (
    <>
      <style>{`
        *{margin:0;padding:0;box-sizing:border-box;}
        body{background:#000;font-family:Tahoma,Verdana,Arial,sans-serif;color:#d7e2ee;}
        button{font-family:Tahoma,Verdana,Arial,sans-serif;}

        .page{min-height:100vh;background:linear-gradient(to bottom,#02060a,#000);padding:32px 22px;}
        .wrap{max-width:1080px;margin:0 auto;background:#07111b;border:1px solid #315f88;}

        .header{
          min-height:104px;background:linear-gradient(to bottom,#173956,#07111b);
          border-bottom:2px solid #315f88;display:flex;align-items:center;
          justify-content:space-between;padding:0 24px;
        }

        .game-header{display:flex;align-items:center;gap:18px;}
        .game-cover{
          width:126px;height:78px;border:1px solid #315f88;background:#050c14;
          overflow:hidden;display:flex;align-items:center;justify-content:center;
        }

        .game-cover img{
          width:100%;
          height:100%;
          object-fit:cover;
          object-position:center center;
          display:block;
        }

        .game-name{
          color:#f2c14e;font-size:15px;font-weight:900;letter-spacing:1.3px;
          text-transform:uppercase;margin-bottom:8px;text-shadow:0 1px 2px #000;
        }

        .ladder-name{
          color:#fff;font-size:30px;font-weight:900;text-transform:uppercase;text-shadow:0 2px 4px #000;
        }

        .system-badge{
          display:inline-flex;align-items:center;margin-top:8px;padding:4px 9px;
          border:1px solid #315f88;border-radius:4px;background:#0a1a28;
          color:#a9c5d9;font-size:11px;font-weight:700;letter-spacing:.2px;
        }

        .avatar-row{height:90px;background:#050b12;border-bottom:1px solid #244b70;position:relative;}

        .team-avatar{
          position:absolute;left:24px;top:8px;width:74px;height:74px;border:1px solid #315f88;
          border-radius:50%;background:#000;display:flex;align-items:center;justify-content:center;color:#8aa7c0;
          font-size:20px;font-weight:900;text-transform:uppercase;z-index:5;
          overflow:hidden;
        }

        .team-avatar img{width:100%;height:100%;object-fit:cover;display:block;}

        .tabs-pad{padding:0 18px;}

        .content{
          padding:8px 18px 18px 18px;display:grid;grid-template-columns:1fr 185px;gap:14px;
        }

        .main{display:flex;flex-direction:column;gap:12px;}
        .panel{border:1px solid #244b70;background:#050b12;}

        .team-head{
          display:grid;grid-template-columns:340px 1fr;gap:12px;
          padding:2px 12px 12px 12px;align-items:stretch;
        }

        .team-logo-box{
          width:340px;min-height:280px;height:280px;margin-left:-6px;border:1px solid #315f88;border-radius:24px;overflow:hidden;
          background:radial-gradient(circle at 50% 40%,#10263b,#000 80%);display:flex;align-items:center;justify-content:center;color:#8aa7c0;
          font-size:13px;font-weight:bold;text-transform:uppercase;
        }

        .team-logo-box img{ width:100%; height:100%; object-fit:contain; display:block; }

        .team-info{
          min-height:280px;border:1px solid #244b70;background:#0a1724;
          padding:28px 20px 20px 20px;display:flex;flex-direction:column;justify-content:flex-start;
        }

        .team-title-block{
          min-height:115px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:12px;
          transform:translateY(-12px);
        }

        .team-name{
          color:#fff;font-size:40px;font-weight:900;text-transform:uppercase;margin-bottom:6px;
          line-height:1;text-shadow:0 2px 4px #000;overflow-wrap:anywhere;
        }

        .team-tag{
          color:#d7ad4a;font-size:11px;font-weight:900;text-transform:uppercase;margin-bottom:2px;
          line-height:1.05;letter-spacing:.3px;
        }

        .team-public-id{
          color:#9ed7ff;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:.35px;
          margin-top:4px;
        }

        .team-follow-row{display:flex;flex-direction:column;align-items:flex-end;gap:7px;color:#a9c3db;font-size:11px;font-weight:bold;text-align:right;}
        .team-follow-error{margin-top:5px;color:#ffb3b3;font-size:11px;}

        .team-line{color:#cfe2f2;font-size:12px;line-height:23px;}
        .team-founded{margin-top:23px;overflow-wrap:anywhere;}
        .team-founded>a{color:#9ed7ff;text-decoration:none;}
        .team-founded>a:hover{text-decoration:underline;}
        .team-founding-error{color:#ffb3b3;font-size:11px;}

        .team-match-actions{
          margin-top:16px;display:grid;grid-template-columns:1fr 1fr;gap:12px;
        }

        .team-action-btn{
          height:44px;border:1px solid #4b95d8;background:linear-gradient(to bottom,#1c4b72,#0a1724);
          color:#fff;font-size:12px;font-weight:900;text-transform:uppercase;cursor:pointer;
          text-decoration:none;display:flex;align-items:center;justify-content:center;
        }

        .team-action-btn.secondary{border-color:#4b95d8;background:linear-gradient(to bottom,#1c4b72,#0a1724);color:#fff;}
        .team-action-btn.locked{opacity:.45;cursor:not-allowed;}

        .panel-title{
          height:32px;background:linear-gradient(to bottom,#18344f,#091521);
          border-bottom:1px solid #244b70;display:flex;align-items:center;justify-content:center;
          color:#d7ad4a;font-size:12px;font-weight:900;text-transform:uppercase;letter-spacing:1px;
        }

        .stats-table,.roster-table{width:100%;border-collapse:collapse;font-size:12px;}
        .table-hint{display:none;}
        .stats-table th,.roster-table th{
          background:#050c14;color:#fff;padding:9px 8px;border-bottom:1px solid #244b70;
          text-align:center;font-size:11px;text-transform:uppercase;
        }

        .stats-table td,.roster-table td{
          color:#cfe2f2;padding:10px 8px;border-bottom:1px solid rgba(255,255,255,.06);text-align:center;
        }

        .stats-table{table-layout:fixed;}
        .stats-table th:first-child,.stats-table td:first-child{width:15%;text-align:left;padding-left:12px;}
        .stats-table th:nth-child(2),.stats-table td:nth-child(2){width:9%;text-align:left;padding-left:0;}
        .stats-table th:nth-child(3),.stats-table td:nth-child(3){width:10%;text-align:center;}

        .xp-head{color:#fff;}
        .xp-cell{color:#fff;font-weight:bold;}
        .level-cell{color:#fff;font-weight:900;text-align:center;}
        .level-pill{
          display:inline-block;min-width:auto;height:auto;line-height:normal;text-align:center;
          background:transparent;border:0;color:#fff;font-weight:900;
        }

        .empty-text{color:#cfe2f2;font-size:13px;text-align:center;padding:36px 10px;}
        .match-table{width:100%;min-width:620px;table-layout:fixed;border-collapse:collapse;font-size:12px;}
        .match-scroll{max-height:166px;overflow:auto;-webkit-overflow-scrolling:touch;}
        .match-table th{position:sticky;top:0;z-index:1;background:#050c14;color:#fff;padding:9px 10px;border-bottom:1px solid #244b70;text-align:left;font-size:11px;text-transform:uppercase;}
        .match-table td{padding:9px 10px;border-bottom:1px solid rgba(255,255,255,.06);color:#cfe2f2;}
        .match-table th,.match-table td{width:20%;overflow-wrap:anywhere;}
        .match-table tr:nth-child(even){background:rgba(31,67,96,.12);}
        .match-table a{color:#7fc7ff;font-weight:900;text-decoration:none;}
        .match-table a:hover{color:#d7ad4a;}
        .rank-up{color:#36e86b;font-weight:900;}
        .rank-down{color:#ff5555;font-weight:900;}

        .result-win{color:#36e86b !important;font-weight:900;}
        .result-loss{color:#ff5555 !important;font-weight:900;}
        .result-upcoming{color:#d7ad4a !important;font-weight:900;}
        .result-playing{color:#ffd35a !important;font-weight:900;}
        .result-dispute{color:#ff5555 !important;font-weight:900;}

        .roster-table th{text-align:left;}
        .roster-table td{text-align:left;}
        .roster-table th:first-child{width:34%;padding-left:60px;}
        .roster-table td:first-child{width:34%;padding-left:18px;}
        .roster-table th:nth-child(2),.roster-table td:nth-child(2){width:14%;}
        .roster-table th:nth-child(3),.roster-table td:nth-child(3){width:15%;text-align:center;}
        .roster-table th:nth-child(4),.roster-table td:nth-child(4){width:20%;text-align:center;}
        .roster-table th:last-child,.roster-table td:last-child{text-align:center;width:13%;}

        .member-name{
          color:#7fc7ff;font-weight:bold;padding-left:18px !important;
        }

        .member-identity{display:flex;align-items:center;gap:18px;}

        .status-box{
          width:24px;height:22px;
          display:flex;align-items:center;justify-content:center;flex-shrink:0;
        }

        .member-text{display:block;line-height:16px;}
        .member-gt{color:#7fc7ff;font-size:13px;font-weight:900;}
        .member-username{display:none;}

        .online-guy{width:10px;height:14px;position:relative;display:inline-block;}
        .online-guy:before{
          content:"";position:absolute;top:0;left:3px;width:5px;height:5px;border-radius:50%;background:#36e86b;
        }
        .online-guy:after{
          content:"";position:absolute;bottom:0;left:1px;width:9px;height:8px;
          border-radius:4px 4px 2px 2px;background:#36e86b;
        }

        .rank{color:#d7ad4a;font-weight:bold;}

        .eligible{
          width:14px;height:14px;border-radius:50%;display:inline-block;vertical-align:middle;
          border:1px solid rgba(255,255,255,.3);
        }

        .eligible.green{background:#36e86b;}
        .eligible.yellow{background:#ffd35a;}
        .eligible.purple{background:#b25fe6;}
        .eligible.red{background:#ff5555;}

        .eligibility-head{display:flex;align-items:center;justify-content:center;gap:8px;}
        .eligibility-help{position:relative;display:inline-flex;align-items:center;}

        .help-button{
          width:15px;height:15px;border-radius:50%;border:1px solid #d7ad4a;
          background:#02070c;color:#d7ad4a;font-size:10px;font-weight:900;cursor:pointer;line-height:13px;
        }

        .help-popup{
          display:none;position:absolute;right:0;top:20px;width:230px;border:1px solid #315f88;
          background:#02070c;color:#cfe2f2;font-size:11px;line-height:16px;padding:9px;z-index:10;text-transform:none;
        }

        .eligibility-help:focus-within .help-popup{display:block;}

        .side{display:flex;flex-direction:column;gap:12px;}
        .side-box{border:1px solid #244b70;background:#050b12;min-height:156px;}
        .side-box.ladder-info-box{min-height:172px;}

        .side-box-title{
          height:30px;background:linear-gradient(to bottom,#18344f,#091521);
          border-bottom:1px solid #244b70;color:#d7ad4a;display:flex;align-items:center;
          justify-content:center;font-size:11px;font-weight:900;text-transform:uppercase;
        }

        .side-box-body{padding:18px 12px;color:#cfe2f2;font-size:12px;line-height:26px;}

        .side-box-body a,.side-box-body button{
          color:#cfe2f2;text-decoration:none;background:none;border:0;padding:0;
          font-size:12px;cursor:pointer;font-family:Tahoma,Verdana,Arial,sans-serif;
        }

        .side-box-body a:hover,.side-box-body button:hover{color:#d7ad4a;}

        .locked-control{color:#66798b;cursor:not-allowed;}
        .danger-link{color:#ff7c7c !important;}
        .danger-link:hover{color:#ffb0b0 !important;}
        .rules-link{color:#7fc7ff !important;font-weight:bold;}

        .footer{
          height:36px;background:#07111b;border-top:1px solid #244b70;
          display:flex;align-items:center;justify-content:center;color:#a9c3db;font-size:11px;
        }

        .loading-text{
          color:#fff;
          padding:40px;
          text-align:center;
          font-size:18px;
          font-weight:900;
          text-transform:uppercase;
        }
        @media(max-width:768px){
          .page{padding:10px 0 32px;}
          .wrap{width:calc(100% - 20px);overflow:hidden;}
          .wrap .site-nav-bar{flex-wrap:nowrap;justify-content:flex-start;gap:18px;overflow-x:auto;padding:0 14px;scrollbar-width:thin;}
          .wrap .site-nav-bar a{flex:0 0 auto;display:flex;align-items:center;min-height:44px;font-size:11px;}
          .header{min-height:84px;padding:14px;}
          .game-header{min-width:0;gap:12px;}
          .game-cover{width:76px;height:58px;flex-shrink:0;}
          .game-name{font-size:11px;margin-bottom:5px;}
          .ladder-name{font-size:20px;overflow-wrap:anywhere;}
          .system-badge{margin-top:6px;padding:4px 8px;font-size:10px;}
          .avatar-row{height:74px;}
          .team-avatar{left:14px;top:7px;width:60px;height:60px;}
          .tabs-pad{padding:0 12px;}
          .content{display:flex;flex-direction:column;padding:4px 12px 14px;gap:12px;}
          .main,.side{width:100% !important;min-width:0;margin:0 !important;}
          .team-head{grid-template-columns:minmax(0,1fr);padding:10px;gap:10px;}
          .team-logo-box{width:100%;height:auto;min-height:0;aspect-ratio:16/9;margin:0;border-radius:12px;}
          .team-info{min-height:0;padding:20px 16px;}
          .team-title-block{min-height:106px;transform:none;margin-bottom:14px;gap:8px;}
          .team-name{font-size:clamp(26px,8vw,36px);overflow-wrap:anywhere;}
          .team-match-actions{gap:8px;}
          .team-action-btn{padding:0 6px;text-align:center;}
          .table-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;}
          .stats-table,.roster-table{display:table;width:100%;max-width:none;min-width:600px;}
          .table-hint{display:block;color:#9bb4c9;font-size:11px;padding:8px 10px 0;}
          .side-box,.side-box.ladder-info-box{min-height:0;}
          .side-box-body{padding:12px 14px;}
        }
      `}</style>

      <main className="page team-detail-page">
        <div className="wrap">
          <header className="header">
            <div className="game-header">
              <div className="game-cover">
                {coverImage ? (
                  <img loading="lazy" decoding="async" src={coverImage} alt={`${gameName} cover`} />
                ) : (
                  <span>{gameName}</span>
                )}
              </div>

              <div>
                <div className="game-name">{gameName}</div>
                <div className="ladder-name">{ladderName}</div>
                {systemName && <span className="system-badge">System: {systemName}</span>}
              </div>
            </div>
          </header>

          <SiteNav
            ladderHref={`/ladders/${team?.platform || "xbox"}/${team?.category || "call-of-duty"}/${team?.game || "modern-warfare-4"}`}
            tournamentHref={`/tournaments?platform=${team?.platform || "xbox"}&category=${team?.category || "call-of-duty"}&game=${team?.game || "modern-warfare-4"}`}
          />

          <div className="avatar-row">
            <div className="team-avatar">
              {team?.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img loading="lazy" decoding="async" src={team.avatar_url as string} alt="Team Avatar" />
              ) : (
                teamTag.slice(0, 2)
              )}
            </div>
          </div>

          <div className="tabs-pad">
            <TeamTabs
              teamId={teamId}
              ladderHref={ladderUrl}
              active="team"
              canEditProfile={canEditTeamProfile}
              canEditRoster={canEditRoster}
            />
          </div>

          {loading ? (
            <div className="loading-text">Loading Team...</div>
          ) : teamLoadError ? (
            <div className="team-founding-error" role="alert">{teamLoadError}</div>
          ) : (
            <section className="content">
              <div className="main">
                <div className="panel">
                  <div className="team-head">
                    <div className="team-logo-box">
                      {team?.logo_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img loading="lazy" decoding="async" src={team.logo_url as string} alt="Team Logo" />
                      ) : (
                        "Team Logo"
                      )}
                    </div>

                    <div className="team-info">
                      <div className="team-title-block">
                        <div>
                          <div className="team-name">{teamName}</div>
                          <div className="team-tag">Clan Tag: {teamTag}</div>
                          <div className="team-public-id">Team ID: {teamPublicId}</div>
                        </div>
                        <div className="team-follow-row">
                          <span>
                            Followers: {teamFollowers === null ? "..." : teamFollowers.toLocaleString()}
                          </span>
                          {team && (
                            <FollowButton
                              targetType="team"
                              targetId={team.id}
                              onChange={async () => {
                                const { data: followData, error: followError } =
                                  await supabase.rpc("gb_community_follow_counts", {
                                    p_target_type: "team",
                                    p_target_id: team.id,
                                  });
                                if (followError) {
                                  setTeamFollowError(followError.message);
                                  return;
                                }
                                const counts = Array.isArray(followData)
                                  ? followData[0]
                                  : followData;
                                setTeamFollowers(
                                  counts ? Number(counts.followers_count) : 0
                                );
                                setTeamFollowError("");
                              }}
                            />
                          )}
                          {teamFollowError && (
                            <div className="team-follow-error" role="alert">{teamFollowError}</div>
                          )}
                        </div>
                      </div>

                      <div className="team-line team-founded">
                        Founded: {team?.created_at ? <time dateTime={team.created_at} title="Founding date (UTC)">
                          {new Date(team.created_at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}
                        </time> : "Not recorded"}
                        {team?.founder_id && !foundingError && <> by {founder?.username
                          ? <Link href={`/profile/${founder.id}`}>{founder.username}</Link>
                          : <span>Founding account unavailable</span>}</>}
                      </div>
                      {foundingError && <p className="team-founding-error" role="alert">{foundingError}</p>}
                      <div className="team-line team-achievements">Achievements</div>

                      <div className="team-match-actions">
                        {canCreateMatch ? (
                          <Link
                            className="team-action-btn"
                            href={`/matches/create?teamId=${teamId}&platform=${team?.platform || "xbox"}&category=${team?.category || "call-of-duty"}&game=${team?.game || "modern-warfare-4"}&ladder=${team?.ladder || "team"}`}
                          >
                            Create Match
                          </Link>
                        ) : (
                          <button className="team-action-btn locked" type="button">
                            Create Match
                          </button>
                        )}

                        <Link
                          className="team-action-btn secondary"
                          href={`/matches/finder?teamId=${teamId}&platform=${team?.platform || "xbox"}&category=${team?.category || "call-of-duty"}&game=${team?.game || "modern-warfare-4"}&ladder=${team?.ladder || "team"}`}
                        >
                          Match Finder
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="panel">
                  <div className="panel-title">Team Stats</div>
                  {teamRankError && <div className="team-follow-error" role="alert">{teamRankError}</div>}

                  <p className="table-hint">Swipe to see all stats →</p>
                  <div className="table-scroll" role="region" aria-label="Team stats, scroll horizontally for more columns" tabIndex={0}>
                  <table className="stats-table">
                    <thead>
                      <tr>
                        <th>Season</th>
                        <th>Place</th>
                        <th>W</th>
                        <th>L</th>
                        <th>Streak</th>
                        <th>Best Streak</th>
                        <th className="xp-head">XP</th>
                        <th>Level</th>
                      </tr>
                    </thead>

                    <tbody>
                      <tr>
                        <td>Current</td>
                        <td>{cleanTeamPlace}{rankMovement !== null && rankMovement !== 0 && (
                          <span className={rankMovement > 0 ? "rank-up" : "rank-down"} aria-label={` ${rankMovement > 0 ? "Up" : "Down"} ${Math.abs(rankMovement)} places after last match`}> {rankMovement > 0 ? "▲" : "▼"}</span>
                        )}</td>
                        <td>{teamWins}</td>
                        <td>{teamLosses}</td>
                        <td>{teamStreak}</td>
                        <td>{teamBestStreak}</td>
                        <td className="xp-cell">{teamXp}</td>
                        <td className="level-cell">
                          <span className="level-pill">{teamLevel}</span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  </div>
                </div>

                  <div className="panel" id="matches">
                    <div className="panel-title">Upcoming & Recent Matches</div>

                    {matchesError ? (
                      <div className="team-follow-error" role="alert">{matchesError}</div>
                    ) : visibleMatches.length === 0 ? (
                      <div className="empty-text">No matches have been played or scheduled.</div>
                    ) : (
                      <div className="match-scroll" role="region" aria-label="Upcoming and recent matches, scroll for more" tabIndex={0}>
                        <table className="match-table">
                          <thead><tr><th>Date</th><th>Time</th><th>Opponent</th><th>Result</th><th>Match Details</th></tr></thead>
                          <tbody>
                        {visibleMatches.map((match) => {
                          const date = matchListDate(match.match_time, match.completed_at);
                          return (
                          <tr key={match.id}>
                            <td title={date.completed ? "Completion date; scheduled date unavailable" : undefined} aria-label={date.completed ? `${date.text}, completion date; scheduled date unavailable` : undefined}>{date.text}</td>
                            <td>{match.match_time && !Number.isNaN(Date.parse(match.match_time)) ? new Date(match.match_time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : match.match_time || "TBD"}</td>
                            <td>{getOpponentName(match)}</td>
                            <td className={resultClass(match, teamId)}>
                              {resultText(match, teamId) === "W" ? "Win" : resultText(match, teamId) === "L" ? "Loss" : resultText(match, teamId)}
                            </td>
                            <td><Link href={`/matches/${match.id}`}>Details</Link>
                              {!!matchGts[match.id]?.length && <div>{matchGts[match.id].join(", ")}</div>}
                            </td>
                          </tr>
                          );
                        })}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {matchGtError && <div className="team-follow-error" role="alert">Match GTs could not be loaded: {matchGtError}</div>}
                  </div>

                <div className="panel" id="roster">
                  <div className="panel-title">Roster</div>
                  {rosterError && <p role="alert">{rosterError}</p>}

                  <p className="table-hint">Swipe to see the full roster →</p>
                  <div className="table-scroll" role="region" aria-label="Roster, scroll horizontally for more columns" tabIndex={0}>
                  <table className="roster-table">
                    <thead>
                      <tr>
                        <th>Member</th>
                        <th>Role</th>
                        <th>GB Rank</th>
                        <th>Member Since</th>
                        <th>
                          <span className="eligibility-head">
                            Eligibility
                            <span className="eligibility-help">
                              <button className="help-button" type="button">?</button>
                              <span className="help-popup">
                                Green means eligible to play. Yellow means awaiting eligibility. Purple means no gaming ID linked for this system. Red means ineligible.
                              </span>
                            </span>
                          </span>
                        </th>
                      </tr>
                    </thead>

                    <tbody>
                      {rosterMembers.length > 0 ? (
                        rosterMembers.map((member) => (
                          <tr key={member.user_id}>
                            <td className="member-name">
                              <div className="member-identity">
                                <Link
                                  className="status-box"
                                  href={`/profile?userId=${encodeURIComponent(member.user_id)}`}
                                >
                                  <span className="online-guy"></span>
                                </Link>

                                <span className="member-text">
                                  <span className="member-gt">{member.username}</span>
                                </span>
                              </div>
                            </td>

                            <td className="rank">{prettyText(normalizeRole(member.role))}</td>
                            <td>{ordinal(member.gb_place)}</td>
                            <td>{memberSince(member.joined_at)}</td>
                            <td>
                              <span className={`eligible ${member.eligibility}`}></span>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={5}>No roster members to display.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  </div>
                </div>
              </div>

              <aside className="side">
                <div className="side-box">
                  <div className="side-box-title">Team Controls</div>

                  <div className="side-box-body">
                    {canEditTeamProfile ? (
                      <Link href={`/teams/${teamId}/edit`}>Edit Team Profile</Link>
                    ) : (
                      <span className="locked-control">Edit Team Profile</span>
                    )}
                    <br />

                    {canEditRoster ? (
                      <Link href={`/teams/${teamId}/roster`}>Edit Roster</Link>
                    ) : (
                      <span className="locked-control">Edit Roster</span>
                    )}
                    <br />

                    {loading ? (
                      <span className="locked-control">Loading team permissions...</span>
                    ) : isLeader ? (
                      <button className="danger-link" onClick={() => setDisbandOpen(true)} type="button">
                        Disband Team
                      </button>
                    ) : viewerIsMember ? (
                      <button className="danger-link" onClick={handleLeave} type="button">
                        Leave Team
                      </button>
                    ) : (
                      <span className="locked-control">You are not a member of this team</span>
                    )}
                  </div>
                </div>

                <div className="side-box ladder-info-box">
                  <div className="side-box-title">Ladder Info</div>

                  <div className="side-box-body">
                    Platform: {platformName}
                    <br />
                    Game: {gameName}
                    <br />
                    Ladder: {ladderName}
                    <br />
                    Ladder Rules:{" "}
                    <a className="rules-link" href={rulesUrl}>
                      View
                    </a>
                    <br />
                    Rankings:{" "}
                    <a className="rules-link" href={ladderUrl}>
                      View Ladder
                    </a>
                  </div>
                </div>
                <TeamStreams teamId={teamId} userId={user?.id} isMember={viewerIsMember && (team?.ladder?.toLowerCase() !== "singles" || team.owner_id === user?.id)} />
              </aside>
            </section>
          )}

          <footer className="footer">© 2026 Competitive Gaming Network</footer>
        </div>
      </main>
      {disbandOpen && user?.id && (
        <TeamDisbandDialog teamId={teamId} teamName={teamName}
          onClose={() => setDisbandOpen(false)} onDone={() => router.push("/home")} />
      )}
    </>
  );
}