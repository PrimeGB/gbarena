"use client";

import Link from "next/link";

import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useUser } from "../../lib/useUser";

export default function AuthNav() {
  const { user, loading } = useUser();
  const [profile, setProfile] = useState(null);
  const metadataUsername = user?.user_metadata?.display_name || user?.user_metadata?.username;
  const currentProfile = profile?.userId === user?.id ? profile : null;
  const username = metadataUsername || currentProfile?.username || "";
  const profileMissing = !metadataUsername && currentProfile?.missing;

  useEffect(() => {
    if (!user || metadataUsername) return;
    let active = true;
    supabase
      .from("profiles")
      .select("username")
      .eq("id", user.id)
      .single()
      .then(({ data, error }) => {
        if (active) setProfile({ userId: user.id, username: data?.username || "", missing: Boolean(error || !data) });
      });
    return () => { active = false; };
  }, [user, metadataUsername]);

  async function handleLogout() {
    await supabase.auth.signOut();
  }

  return (
    <div className="top-right-group">
      {loading ? (
        <span className="top-btn">Loading...</span>
      ) : user ? (
        <>
          <Link className="top-btn" href="/profile">
            {profileMissing ? "Complete profile" : `Hi, ${username || "Profile"}`}
          </Link>
          <span className="top-sep">|</span>
          <button
            type="button"
            className="top-btn"
            onClick={handleLogout}
            style={{ background: "none", border: "none", padding: 0 }}
          >
            Logout
          </button>
        </>
      ) : (
        <>
          <Link className="top-btn" href="/login">
            Login
          </Link>
          <span className="top-sep">|</span>
          <Link className="top-btn" href="/join">
            Join
          </Link>
        </>
      )}
    </div>
  );
}
