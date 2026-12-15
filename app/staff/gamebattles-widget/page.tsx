"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/lib/useUser";
import { GameBattlesPlayerWidget } from "@/app/components/GameBattlesPlayerWidget";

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
