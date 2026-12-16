"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/lib/useUser";
import StaffPlayerPicker from "../dashboard/StaffPlayerPicker";
import "../ambassadors/creator-management.css";

type Look = { id: string; name: string; kind: "background" | "banner"; image_path: string };

export default function ProfileLooksManagement() {
  const { user, loading } = useUser();
  const [looks, setLooks] = useState<Look[] | null>(null);
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Look["kind"]>("background");
  const [file, setFile] = useState<File | null>(null);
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
    if (!file || !name.trim()) { setError("Enter a name and choose an image."); return; }
    const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[file.type];
    if (!extension || file.size > 5 * 1024 * 1024) {
      setError("Choose a JPG, PNG or WebP image no larger than 5 MB.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    const path = `${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await supabase.storage.from("special-profile-looks").upload(path, file, { contentType: file.type });
    if (uploadError) {
      setError(`Image could not be uploaded: ${uploadError.message}`);
    } else {
      const { error: createError } = await supabase.rpc("gb_founder_create_profile_look", {
        p_name: name.trim(), p_kind: kind, p_image_path: path,
      });
      if (createError) setError(`Look could not be created: ${createError.message}`);
      else {
        setNotice("Look created. Choose a player below to award it.");
        setName(""); setFile(null); setKind("background");
        form.reset();
        await load();
      }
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
          <p>Upload a JPG, PNG or WebP image up to 5 MB. Backgrounds appear behind the profile; banners appear behind the player details.</p>
          <form className="creator-form" onSubmit={createLook}>
            <label>Look name <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required /></label>
            <label>Type <select value={kind} onChange={(event) => setKind(event.target.value === "banner" ? "banner" : "background")}>
              <option value="background">Background</option><option value="banner">Banner</option>
            </select></label>
            <label>Image <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setFile(event.target.files?.[0] || null)} required /></label>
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
            {looks.map((look) => <option key={look.id} value={look.id}>{look.name} ({look.kind})</option>)}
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
