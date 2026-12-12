"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  GamingAccount,
  gamingCategoryLabel,
  gamingGameLabel,
  gamingPlatformLabel,
} from "../../../lib/gamingAccounts";
import { ladderPlatformLabel } from "../../../lib/ladderCatalog";
import { supabase } from "../../../lib/supabase";
import { useUser } from "../../../lib/useUser";

type ProfileAccounts = {
  username: string | null;
  gt_xbox: string | null;
  xbox_gt: string | null;
  gt_playstation: string | null;
  psn_gt: string | null;
  gt_nintendo: string | null;
  nintendo_gt: string | null;
  gt_pc: string | null;
  pc_gt: string | null;
};
type LinkedId = { id: string; service: string; account_id: string };
type PublicProfileIdentity = {
  platform: string | null;
  display_name: string;
  is_gamertag: boolean;
};

type AccountResult =
  | { userId: string; error: string; profile: null; accounts: GamingAccount[]; linkedIds: LinkedId[]; publicIdentity: null; isOwner: boolean }
  | { userId: string; error: ""; profile: ProfileAccounts; accounts: GamingAccount[]; linkedIds: LinkedId[]; publicIdentity: PublicProfileIdentity | null; isOwner: boolean };

function GamingAccountsContent() {
  const { user, loading } = useUser();
  const searchParams = useSearchParams();
  const requestedUserId = searchParams.get("userId") || "";
  const viewedUserId = requestedUserId || user?.id || "";
  const [result, setResult] = useState<AccountResult | null>(null);

  useEffect(() => {
    if (loading || !viewedUserId) return;
    let active = true;

    async function loadAccounts() {
      const isOwner = user?.id === viewedUserId;
      const profileResult = await supabase.from("profiles").select("username").eq("id", viewedUserId).maybeSingle();
      if (!active) return;
      if (profileResult.error || !profileResult.data) {
        setResult({ userId: viewedUserId, error: profileResult.error ? `Gaming accounts could not be loaded: ${profileResult.error.message}` : "Player profile not found.", profile: null, accounts: [], linkedIds: [], publicIdentity: null, isOwner });
        return;
      }

      if (!isOwner) {
        const { data: identityRows, error: identityError } = await supabase.rpc(
          "gb_public_profile_identity",
          { p_user_id: viewedUserId },
        );
        if (!active) return;
        const identity = Array.isArray(identityRows) ? identityRows[0] as PublicProfileIdentity | undefined : undefined;
        if (identityError || !identity) {
          setResult({
            userId: viewedUserId,
            error: identityError
              ? `Public identity could not be loaded: ${identityError.message}`
              : "This player's selected public identity is unavailable.",
            profile: null,
            accounts: [],
            linkedIds: [],
            publicIdentity: null,
            isOwner,
          });
          return;
        }
        setResult({
          userId: viewedUserId,
          error: "",
          profile: {
            username: profileResult.data.username,
            gt_xbox: null, xbox_gt: null,
            gt_playstation: null, psn_gt: null,
            gt_nintendo: null, nintendo_gt: null,
            gt_pc: null, pc_gt: null,
          },
          accounts: [],
          linkedIds: [],
          publicIdentity: identity,
          isOwner,
        });
        return;
      }

      const { data: legacyRows, error: legacyError } = await supabase.rpc("gb_my_legacy_profile_ids");
      if (!active) return;
      if (legacyError || !Array.isArray(legacyRows) || !legacyRows[0]) {
        setResult({
          userId: viewedUserId,
          error: `Gaming IDs could not be loaded${legacyError ? `: ${legacyError.message}` : "."}`,
          profile: null,
          accounts: [],
          linkedIds: [],
          publicIdentity: null,
          isOwner,
        });
        return;
      }
      const legacy = legacyRows[0] as Omit<ProfileAccounts, "username">;
      const [accountsResult, linkedResult] = await Promise.all([
        supabase
          .from("gaming_accounts")
          .select("id,user_id,platform,category,game,account_id")
          .eq("user_id", viewedUserId)
          .order("platform")
          .order("category")
          .order("game"),
        supabase.from("profile_linked_ids").select("id,service,account_id")
          .eq("user_id", viewedUserId).order("created_at"),
      ]);
      if (!active) return;

      if (accountsResult.error || linkedResult.error) {
        const message = accountsResult.error?.message || linkedResult.error?.message;
        setResult({ userId: viewedUserId, error: `Gaming accounts could not be loaded: ${message}`, profile: null, accounts: [], linkedIds: [], publicIdentity: null, isOwner });
      } else {
        setResult({
          userId: viewedUserId,
          error: "",
          profile: { username: profileResult.data.username, ...legacy },
          accounts: (accountsResult.data || []) as GamingAccount[],
          linkedIds: linkedResult.data || [],
          publicIdentity: null,
          isOwner,
        });
      }
    }

    void loadAccounts();
    return () => { active = false; };
  }, [loading, viewedUserId, user?.id]);

  const current = result?.userId === viewedUserId ? result : null;
  const profile = current?.profile;
  const generalIds = profile
    ? current?.isOwner
      ? [
          { platform: "xbox", id: profile.gt_xbox || profile.xbox_gt },
          { platform: "playstation", id: profile.gt_playstation || profile.psn_gt },
          { platform: "nintendo", id: profile.gt_nintendo || profile.nintendo_gt },
          { platform: "pc", id: profile.gt_pc || profile.pc_gt },
        ].filter((entry) => entry.id)
      : current?.publicIdentity
        ? [{ platform: current.publicIdentity.platform || "GameBattles", id: current.publicIdentity.display_name }]
        : []
    : [];
  const platformGroups = Array.from(new Set(current?.accounts.map((account) => account.platform) || []));
  const backHref = requestedUserId ? `/profile?userId=${encodeURIComponent(requestedUserId)}` : "/profile";

  return (
    <main className="ga-page">
      <style>{`
        .ga-page{min-height:100vh;padding:28px 16px 60px;background:radial-gradient(circle at top,#123654,#02060a 55%);color:#d7e2ee;font-family:Tahoma,Verdana,Arial,sans-serif}
        .ga-shell{max-width:1000px;margin:0 auto}
        .ga-back{color:#8ac6f5;text-decoration:none;font-size:13px}
        .ga-header{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin:18px 0}
        .ga-title{margin:0;color:#fff;font-size:27px}
        .ga-sub{margin:7px 0 0;color:#a9c3db;font-size:13px;line-height:1.5}
        .ga-section{margin-top:14px;border:1px solid #315f88;background:#07111b}
        .ga-section h2{margin:0;padding:10px 14px;background:linear-gradient(to bottom,#1f4c73,#0b2438);color:#f2c14e;font-size:13px;text-transform:uppercase}
        .ga-body{padding:14px}
        .ga-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:10px}
        .ga-card{min-width:0;padding:13px;border:1px solid #244b70;background:#050b12}
        .ga-card strong{display:block;color:#fff;font-size:15px;overflow-wrap:anywhere}
        .ga-label{margin-bottom:6px;color:#8fb4d2;font-size:11px;font-weight:bold;text-transform:uppercase}
        .ga-game{margin-top:7px;color:#c0d5e7;font-size:12px;line-height:1.5;overflow-wrap:anywhere}
        .ga-note{margin:0 0 12px;color:#a9c3db;font-size:12px;line-height:1.5}
        .ga-empty{color:#a9c3db;font-size:13px;line-height:1.6}
        .ga-error{padding:12px;border:1px solid #a83e3e;color:#ffd5d5}
      `}</style>
      <div className="ga-shell">
        <Link className="ga-back" href={backHref}>Back to profile</Link>
        <div className="ga-header">
          <div>
            <h1 className="ga-title">{profile?.username ? `${profile.username}'s Gaming Accounts` : "Gaming Accounts"}</h1>
            <p className="ga-sub">
              {current?.isOwner
                ? "Gamertags and usernames linked to this profile."
                : "This public view shows only the identity selected by the player. Full linked-account details are private to the account owner."}
            </p>
          </div>
        </div>

        {loading || (viewedUserId && !current) ? (
          <p className="ga-empty" role="status">Loading gaming accounts...</p>
        ) : !viewedUserId ? (
          <p className="ga-empty">Sign in to view your gaming accounts. <Link className="ga-back" href="/login">Sign in</Link></p>
        ) : current?.error ? (
          <p className="ga-error" role="alert">{current.error}</p>
        ) : (
          <>
            {generalIds.length > 0 && (
              <section className="ga-section">
                <h2>{current?.isOwner ? "Profile System IDs" : "Selected Public Identity"}</h2>
                <div className="ga-body">
                  <p className="ga-note">
                    {current?.isOwner
                      ? "These profile IDs are self-entered and do not establish account ownership."
                      : "This is the only gaming identity shared publicly by this profile."}
                  </p>
                  <div className="ga-grid">
                    {generalIds.map((entry) => (
                      <div className="ga-card" key={entry.platform}>
                        <div className="ga-label">{ladderPlatformLabel(entry.platform) || entry.platform}</div>
                        <strong>{entry.id}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}
            {current && current.linkedIds.length > 0 && (
              <section className="ga-section">
                <h2>More Gamertags &amp; Usernames</h2>
                <div className="ga-body ga-grid">
                  {current.linkedIds.map((entry) => <div className="ga-card" key={entry.id}>
                    <div className="ga-label">{entry.service}</div><strong>{entry.account_id}</strong>
                  </div>)}
                </div>
              </section>
            )}
            {platformGroups.map((platform) => (
              <section className="ga-section" key={platform}>
                <h2>{ladderPlatformLabel(platform) || (platform === "ea" ? "EA" : gamingPlatformLabel(platform))}</h2>
                <div className="ga-body ga-grid">
                  {current?.accounts.filter((account) => account.platform === platform).map((account) => (
                    <div className="ga-card" key={account.id}>
                      <div className="ga-label">{gamingPlatformLabel(account.platform)}</div>
                      <strong>{account.account_id}</strong>
                      <div className="ga-game">{gamingCategoryLabel(account.category)} · {gamingGameLabel(account.category, account.game)}</div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
            {generalIds.length === 0 && platformGroups.length === 0 && !current?.linkedIds.length && (
              <section className="ga-section">
                <h2>Gaming Accounts</h2>
                <div className="ga-body ga-empty">
                  {current?.isOwner
                    ? "No gaming accounts linked yet."
                    : "No additional gaming IDs are public for this player."}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}

export default function GamingAccountsPage() {
  return <Suspense fallback={<div>Loading gaming accounts...</div>}><GamingAccountsContent /></Suspense>;
}
