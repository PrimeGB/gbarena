"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useUser } from "@/lib/useUser";
import { supabase } from "@/lib/supabase";
import AwardArt from "../AwardArt";
import "../showcase.css";

export default function OgClaimPage() {
  const { user, loading } = useUser();
  const [username, setUsername] = useState("");
  const [rank, setRank] = useState("");
  const [history, setHistory] = useState("");
  const [proof, setProof] = useState("");
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const { error: claimError } = await supabase.rpc("gb_submit_og_gb_claim", {
      old_username: username.trim(), old_rank: rank.trim(), claim_details: history.trim(), proof: proof.trim(),
    });
    setSaving(false);
    if (claimError) setError(`Your claim could not be submitted: ${claimError.message}`);
    else setSubmitted(true);
  }

  return (
    <main className="aw-page">
      <div className="aw-shell">
        <Link className="aw-back" href="/awards">← Back to awards</Link>
        <header className="aw-claim-hero">
          <div><p className="aw-eyebrow">THE ORIGINALS NEVER FADE</p><h1>Claim your OG-GB legacy</h1>
            <p>Were you there for the original GameBattles? Tell us your story. This award celebrates the players who helped build that legacy.</p>
            <p>Staff will review your submission before awarding OG-GB. Please don&apos;t include passwords or private account information.</p>
          </div>
          <AwardArt name="OG-GB" group="Legacy" height={210} />
        </header>
        <section className="aw-claim">
          {loading ? <p>Checking your account…</p> : !user ? <p><Link href="/login?next=%2Fawards%2Fog-gb">Sign in</Link> to submit your OG-GB claim.</p> : submitted ? (
            <p role="status">Your claim is in the staff review queue. Thank you for sharing your GameBattles story!</p>
          ) : (
            <form onSubmit={submit}>
              <h2>Tell us about your original account</h2>
              <label>Original GameBattles username<input required minLength={2} maxLength={100} value={username} onChange={(e) => setUsername(e.target.value)} /></label>
              <label>Original GB rank<input required maxLength={100} value={rank} onChange={(e) => setRank(e.target.value)} placeholder="If you don't remember, say so" /></label>
              <label>Your GameBattles history<textarea required minLength={20} maxLength={700} value={history} onChange={(e) => setHistory(e.target.value)} placeholder="Tell us when you played, your games, teams or anything else that helps us verify your story." /></label>
              <label>Supporting evidence or links <span>(optional)</span><textarea maxLength={4000} value={proof} onChange={(e) => setProof(e.target.value)} placeholder="Public screenshots, old profile links, teammates, or other helpful details" /></label>
              {error && <p role="alert" className="aw-error">{error}</p>}
              <button className="aw-primary" disabled={saving}>{saving ? "Submitting…" : "Submit for staff review"}</button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
