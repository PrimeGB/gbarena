"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/lib/useUser";
import { CREATOR_THEMES, isCreatorTheme, type CreatorTheme } from "@/lib/creatorProfileStyles";
import StaffPlayerPicker from "../dashboard/StaffPlayerPicker";
import "../ambassadors/creator-management.css";

type Look = { id: string; name: string; kind: "background" | "banner" | "full_profile"; image_path: string; banner_image_path: string | null; theme: string | null };

export default function ProfileLooksManagement() {
  const { user, loading } = useUser();
  const [looks, setLooks] = useState<Look[] | null>(null);
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"banner" | "full_profile">("banner");
  const [theme, setTheme] = useState<CreatorTheme>("gold");
  const [file, setFile] = useState<File | null>(null);
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [lookId, setLookId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase.rpc("gb_founder_profile_looks");
    if (loadError) setError(`Looks could not be loaded: ${loadError.message}`);
    else if (!Array.isArray(data)) setError("Looks could not be loaded: invalid response.");
    else setLooks(data as Look[]);
  }, []);

  useEffect(() => {
    if (user?.id) void Promise.resolve().then(load);
  }, [user?.id, load]);

  async function createLook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!file || !name.trim() || (kind === "full_profile" && !bannerFile)) { setError("Enter a name and choose the required images."); return; }
    const files = kind === "full_profile" && bannerFile ? [file, bannerFile] : [file];
    const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
    if (files.some((image) => !extensions[image.type] || image.size > 5 * 1024 * 1024)) {
      setError("Choose JPG, PNG or WebP images no larger than 5 MB each.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    const paths: string[] = [];
    let failure = "";
    for (const image of files) {
      const path = `${crypto.randomUUID()}.${extensions[image.type]}`;
      const { error: uploadError } = await supabase.storage.from("special-profile-looks").upload(path, image, { contentType: image.type });
      if (uploadError) { failure = `Image could not be uploaded: ${uploadError.message}`; break; }
      paths.push(path);
    }
    if (!failure) {
      const result = kind === "full_profile"
        ? await supabase.rpc("gb_founder_create_full_profile_look", { p_name: name.trim(), p_background_path: paths[0], p_banner_path: paths[1], p_theme: theme })
        : await supabase.rpc("gb_founder_create_profile_look", { p_name: name.trim(), p_kind: "banner", p_image_path: paths[0] });
      if (result.error) failure = `Look could not be created: ${result.error.message}`;
    }
    if (failure) {
      if (paths.length) {
        const { error: cleanupError } = await supabase.storage.from("special-profile-looks").remove(paths);
        if (cleanupError) failure += ` Uploaded images could not be removed: ${cleanupError.message}`;
      }
      setError(failure);
    } else {
      setNotice("Look created. Choose a player below to award it.");
      setName(""); setFile(null); setBannerFile(null); setKind("banner"); setTheme("gold");
      form.reset();
      await load();
    }
    setBusy(false);
  }

  async function changeAccess(unlocked: boolean) {
    if (!username.trim()) { setError("Choose a player."); return; }
    setBusy(true); setError(""); setNotice("");
    const { data, error: rpcError } = await supabase.rpc("gb_founder_set_special_profile_access", {
      p_username: username.trim(), p_unlocked: unlocked,
    });
    if (rpcError) setError(`Access could not be changed: ${rpcError.message}`);
    else setNotice(`${data}'s studio is ${unlocked ? "unlocked" : "locked"}.`);
    setBusy(false);
  }

  async function changeAward(awarded: boolean) {
    if (!username.trim() || !lookId) { setError("Choose a player and a look."); return; }
    setBusy(true); setError(""); setNotice("");
    const { data, error: rpcError } = await supabase.rpc("gb_founder_set_profile_look_award", {
      p_username: username.trim(), p_look_id: lookId, p_awarded: awarded,
    });
    if (rpcError) setError(`Award could not be changed: ${rpcError.message}`);
    else setNotice(`${data}'s look was ${awarded ? "awarded" : "removed"}.`);
    setBusy(false);
  }

  return <main className="creator-admin"><div className="creator-shell">
    <Link href="/staff/dashboard" className="creator-back">← Staff dashboard</Link>
    <header className="creator-heading"><p>FOUNDER ONLY</p><h1>Special Profile Studio</h1>
      <span>Create looks, unlock the studio and award looks to players.</span></header>
    {loading ? <p>Checking your account...</p> : !user ? <p>Please sign in with a Founder account.</p> : <>
      {error && <p className="creator-error" role="alert">{error}</p>}
      {notice && <p className="creator-notice" role="status">{notice}</p>}
      {looks && <>
        <section className="creator-members creator-section">
          <h2>Create a profile look</h2>
          <p>Create a banner or a complete profile with a matching banner, background and full-page style. Images can be JPG, PNG or WebP up to 5 MB each.</p>
          <form className="creator-form" onSubmit={createLook}>
            <label>Look name <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required /></label>
            <label>Type <select value={kind} onChange={(event) => setKind(event.target.value === "full_profile" ? "full_profile" : "banner")}>
              <option value="banner">Banner only</option><option value="full_profile">Complete profile</option>
            </select></label>
            {kind === "full_profile" && <label>Full-profile style <select value={theme} onChange={(event) => { if (isCreatorTheme(event.target.value)) setTheme(event.target.value); }}>
              {CREATOR_THEMES.filter((item) => item.id !== "classic").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>}
            <label>{kind === "full_profile" ? "Profile background" : "Banner image"} <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setFile(event.target.files?.[0] || null)} required /></label>
            {kind === "full_profile" && <label>Matching banner <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setBannerFile(event.target.files?.[0] || null)} required /></label>}
            <button className="creator-primary" disabled={busy}>{busy ? "Working..." : "Create look"}</button>
          </form>
        </section>
        <section className="creator-members creator-section">
          <h2>Player access and rewards</h2>
          <p>Locking the studio hides selected looks but keeps the player’s awards.</p>
          <StaffPlayerPicker value={username} onChange={setUsername} />
          <p><button className="creator-primary" type="button" disabled={busy} onClick={() => void changeAccess(true)}>Unlock studio</button>{" "}
            <button type="button" disabled={busy} onClick={() => void changeAccess(false)}>Lock studio</button></p>
          <label>Look <select value={lookId} onChange={(event) => setLookId(event.target.value)}>
            <option value="">Choose a look</option>
            {looks.map((look) => <option key={look.id} value={look.id}>{look.name} ({look.kind === "full_profile" ? "complete profile" : look.kind})</option>)}
          </select></label>
          <p><button className="creator-primary" type="button" disabled={busy || !looks.length} onClick={() => void changeAward(true)}>Award look</button>{" "}
            <button className="creator-secondary" type="button" disabled={busy || !looks.length} onClick={() => void changeAward(false)}>Remove award</button></p>
          {looks.find((look) => look.id === lookId) && <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={supabase.storage.from("special-profile-looks").getPublicUrl(looks.find((look) => look.id === lookId)!.image_path).data.publicUrl}
              alt="Selected look preview" style={{ maxWidth: "100%", maxHeight: 180, objectFit: "contain" }} />
          </figure>}
        </section>
      </>}
    </>}
  </div></main>;
}
