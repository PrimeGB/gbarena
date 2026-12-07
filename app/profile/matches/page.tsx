"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { useUser } from "../../../lib/useUser";

type MatchHistory = {
  id: string;
  teamName: string;
  opponent: string;
  platform: string;
  result: string;
  xp: number | null;
  date: string;
  gamertags: string[];
};

export default function ProfileMatchesPage() {
  const { user, loading } = useUser();
  const [history, setHistory] = useState<{ userId: string; matches: MatchHistory[]; error: string } | null>(null);

  useEffect(() => {
    let active = true;
    if (!user?.id) return;
    const userId = user.id;
    async function loadHistory() {
      const { data: participantRows, error: participantError } = await supabase.from("match_participants")
        .select("match_id,team_id,team_name_at_match").eq("user_id", userId);
      if (participantError) throw new Error(participantError.message);
      const participants = participantRows || [];
      const ids = [...new Set(participants.map((row) => row.match_id))];
      if (!ids.length) return [];
      const [matchResult, xpResult] = await Promise.all([
        supabase.from("matches").select("id,posting_team_id,accepting_team_id,platform,status,winning_team_id,losing_team_id,match_time,created_at").in("id", ids).order("created_at", { ascending: false }),
        supabase.from("xp_ledger").select("match_id,xp").eq("user_id", userId).in("match_id", ids),
      ]);
      if (matchResult.error) throw new Error(matchResult.error.message);
      if (xpResult.error) throw new Error(xpResult.error.message);
      const rows = matchResult.data || [];
      const teamIds = [...new Set(rows.flatMap((row) => [row.posting_team_id, row.accepting_team_id]).filter(Boolean))];
      const teamResult = teamIds.length ? await supabase.from("teams").select("id,name").in("id", teamIds) : { data: [], error: null };
      if (teamResult.error) throw new Error(teamResult.error.message);
      const teams = new Map((teamResult.data || []).map((team) => [team.id, team.name]));
      return Promise.all(rows.map(async (row) => {
        const participant = participants.find((entry) => entry.match_id === row.id);
        const opponentId = participant?.team_id === row.posting_team_id ? row.accepting_team_id : row.posting_team_id;
        const identityResult = await supabase.rpc("gb_match_participant_identities", { p_match_id: row.id });
        if (identityResult.error) throw new Error(identityResult.error.message);
        const identityRows = (identityResult.data || []) as { account_id_at_match: string | null }[];
        const xp = (xpResult.data || []).filter((entry) => entry.match_id === row.id);
        return {
          id: row.id,
          teamName: participant?.team_name_at_match || teams.get(participant?.team_id) || "Team unavailable",
          opponent: teams.get(opponentId) || "Team unavailable",
          platform: row.platform || "Unknown",
          result: row.winning_team_id === participant?.team_id ? "Win" : row.losing_team_id === participant?.team_id ? "Loss" : row.status || "Pending",
          xp: xp.length ? xp.reduce((sum, entry) => sum + Number(entry.xp || 0), 0) : null,
          date: row.match_time || row.created_at || "Unknown",
          gamertags: identityRows.map((entry) => entry.account_id_at_match?.trim() || "GT unavailable"),
        };
      }));
    }
    void loadHistory().then((matches) => {
      if (active) setHistory({ userId, matches, error: "" });
    }).catch((error: unknown) => {
      if (active) setHistory({ userId, matches: [], error: error instanceof Error ? error.message : "Could not load matches." });
    });
    return () => { active = false; };
  }, [user?.id]);

  const current = history?.userId === user?.id ? history : null;
  const matches = current?.matches || [];

  return (
    <>
      <style>{`
        body{
          margin:0;
          background:#000;
          font-family:Tahoma,Verdana,Arial,sans-serif;
          color:#d7e2ee;
        }

        a{
          text-decoration:none;
        }

        .wrapper{
          width:1040px;
          margin:0 auto;
        }

        .top-strip{
          height:22px;
          background:linear-gradient(to bottom,#c40000,#6a0000);
          border-bottom:1px solid #140000;
          display:flex;
          justify-content:flex-end;
          align-items:center;
          padding:0 12px;
        }

        .top-strip a{
          color:#fff;
          font-size:10px;
          font-weight:bold;
          margin-left:12px;
        }

        .header{
          height:86px;
          background:#0a1622;
          border-left:1px solid #3b7fc2;
          border-right:1px solid #3b7fc2;
          border-bottom:2px solid #4f93d6;
          display:flex;
          align-items:center;
          padding:0 14px;
        }

        .logo-main{
          font-size:28px;
          font-weight:bold;
          color:#eaf5ff;
        }

        .logo-sub{
          color:#f2c14e;
          font-size:10px;
          text-transform:uppercase;
          margin-top:4px;
        }

        .title-bar{
          margin-top:8px;
          height:34px;
          background:linear-gradient(to bottom,#1f4c73,#0b2438);
          border:1px solid #3b7fc2;
          display:flex;
          align-items:center;
          padding-left:10px;
          color:#f2c14e;
          font-size:15px;
          font-weight:bold;
          text-transform:uppercase;
        }

        .tabs{
          height:28px;
          background:#07111b;
          border-left:1px solid #3b7fc2;
          border-right:1px solid #3b7fc2;
          border-bottom:1px solid #3b7fc2;
          display:flex;
          align-items:flex-end;
          padding-left:8px;
        }

        .tab{
          height:22px;
          padding:5px 12px 0;
          background:#0f2a40;
          border:1px solid #3b7fc2;
          border-bottom:none;
          color:#d7eaff;
          font-size:10px;
          margin-right:4px;
        }

        .tab.active{
          background:#173b59;
          color:#fff;
          font-weight:bold;
        }

        .box{
          background:#07111b;
          border:1px solid #3b7fc2;
          margin-top:8px;
        }

        .box-title{
          height:23px;
          background:linear-gradient(to bottom,#1f4c73,#0b2438);
          border-bottom:1px solid #3b7fc2;
          color:#f2c14e;
          font-weight:bold;
          font-size:10px;
          text-transform:uppercase;
          display:flex;
          align-items:center;
          padding-left:8px;
        }

        .box-body{
          padding:8px;
        }

        .match-table{
          width:100%;
          border-collapse:collapse;
        }

        .match-table th{
          background:#0a1622;
          color:#f2c14e;
          font-size:10px;
          text-transform:uppercase;
          border-bottom:1px solid #3b7fc2;
          padding:8px;
          text-align:left;
        }

        .match-table td{
          border-bottom:1px solid #13293d;
          padding:8px;
          font-size:10px;
          color:#d7eaff;
        }

        .match-table tr:hover{
          background:#12324b;
        }

        .win{
          color:#00ff88;
          font-weight:bold;
        }

        .loss{
          color:#ff6b6b;
          font-weight:bold;
        }

        .xp-positive{
          color:#00ff88;
          font-weight:bold;
        }

        .xp-negative{
          color:#ff6b6b;
          font-weight:bold;
        }

        .empty-message{
          text-align:center;
          padding:30px;
          color:#d7eaff;
          font-size:13px;
        }

        .empty-message strong{
          display:block;
          color:#f2c14e;
          font-size:16px;
          margin-bottom:8px;
        }

        .footer{
          margin-top:8px;
          height:26px;
          background:#0a1622;
          border:1px solid #3b7fc2;
          display:flex;
          align-items:center;
          justify-content:center;
          color:#a9c3db;
          font-size:10px;
        }
      `}</style>

      <div className="wrapper">
        <header className="header">
          <div>
            <div className="logo-main">GameBattles</div>
            <div className="logo-sub">Where Gaming Finds Its Edge</div>
          </div>
        </header>

        <div className="title-bar">My Matches</div>

        <div className="tabs">
          <Link className="tab" href="/profile">Profile</Link>
          <Link className="tab" href="/profile/teams">Teams</Link>
          <Link className="tab active" href="/profile/matches">Matches</Link>
          <Link className="tab" href="/profile/friends">Friends</Link>
        </div>

        <div className="box">
          <div className="box-title">Recent Matches</div>

          <div className="box-body">
            {loading || (user && !current) ? (
              <div className="empty-message" role="status">Loading matches...</div>
            ) : !user ? (
              <div className="empty-message"><Link href="/login">Sign in</Link> to view your matches.</div>
            ) : current?.error ? (
              <div className="empty-message" role="alert">Matches could not be loaded: {current.error}</div>
            ) : matches.length === 0 ? (
              <div className="empty-message">
                <strong>No matches yet.</strong>
                Join a ladder or tournament to start building your record.
              </div>
            ) : (
              <table className="match-table">
                <thead>
                  <tr>
                    <th>Team Name</th>
                    <th>Opponent</th>
                    <th>Platform</th>
                    <th>Result</th>
                    <th>XP</th>
                    <th>Date</th>
                  </tr>
                </thead>

                <tbody>
                  {matches.map((match) => (
                    <tr key={match.id}>
                      <td>{match.teamName}</td>
                      <td><Link href={`/matches/${match.id}`}>{match.opponent}</Link>
                        {!!match.gamertags.length && <div>GTs: {match.gamertags.join(", ")}</div>}
                      </td>
                      <td>{match.platform}</td>
                      <td className={match.result === "Win" ? "win" : "loss"}>
                        {match.result}
                      </td>
                      <td className={match.xp !== null && match.xp >= 0 ? "xp-positive" : "xp-negative"}>
                        {match.xp === null ? "—" : `${match.xp > 0 ? "+" : ""}${match.xp} XP`}
                      </td>
                      <td>{match.date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <footer className="footer">
          © 2026 Competitive Gaming Network
        </footer>
      </div>
    </>
  );
}