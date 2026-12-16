"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "../../../lib/supabase";
import { getProfileListVisibility, setProfileListVisibility, type ProfileList, type ProfileListVisibility } from "../../../lib/profileListVisibility";
import { isCreatorTheme } from "../../../lib/creatorProfileStyles";
import StylePreview from "../creator-style/StylePreview";

const lists: { key: ProfileList; label: string }[] = [
  { key: "awards", label: "All awards" },
  { key: "friends", label: "All friends" },
  { key: "teams", label: "All teams" },
];
type ProfileLook = { id: string; name: string; kind: "background" | "banner" | "full_profile"; image_path: string; banner_image_path: string | null; theme: string | null; selected: boolean };

export default function ProfileControls({ userId, isOwner }: { userId: string; isOwner: boolean }) {
  const [visibility, setVisibility] = useState<ProfileListVisibility | null>(null);
  const [specialAccess, setSpecialAccess] = useState<boolean | null>(null);
  const [visibilityError, setVisibilityError] = useState("");
  const [specialError, setSpecialError] = useState("");
  const [savingList, setSavingList] = useState<ProfileList | null>(null);
  const [looks, setLooks] = useState<ProfileLook[] | null>(null);
  const [lookBusy, setLookBusy] = useState(false);
  const [lookMessage, setLookMessage] = useState("");

  useEffect(() => {
    let active = true;
    void getProfileListVisibility(userId).then((value) => {
      if (active) { setVisibility(value); setVisibilityError(""); }
    }, (error: unknown) => {
      if (active) setVisibilityError(`List settings could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
    });
    void supabase.rpc("gb_my_special_profile_access").then(({ data, error }) => {
      if (!active) return;
      if (error || typeof data !== "boolean") {
        setSpecialError(`Special profile access could not be loaded${error ? `: ${error.message}` : "."}`);
      } else {
        setSpecialAccess(data);
        setSpecialError("");
        if (data) {
          void supabase.rpc("gb_my_profile_looks").then(({ data: rows, error: lookError }) => {
            if (!active) return;
            if (lookError || !Array.isArray(rows)) setSpecialError(`Profile looks could not be loaded${lookError ? `: ${lookError.message}` : "."}`);
            else setLooks(rows as ProfileLook[]);
          });
        }
      }
    });
    return () => { active = false; };
  }, [userId]);

  async function changeVisibility(list: ProfileList, value: boolean) {
    if (savingList) return;
    setSavingList(list);
    setVisibilityError("");
    try {
      await setProfileListVisibility(list, value);
      setVisibility((current) => current && { ...current, [list]: value });
    } catch (error) {
      setVisibilityError(`List setting could not be saved: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSavingList(null);
    }
  }

  async function selectLook(kind: ProfileLook["kind"], id: string | null) {
    setLookBusy(true); setSpecialError(""); setLookMessage("");
    const { error } = await supabase.rpc("gb_select_profile_look", {
      p_kind: kind, p_look_id: id,
    });
    if (error) setSpecialError(`Look could not be saved: ${error.message}`);
    else {
      setLooks((current) => current && current.map((look) => ({
        ...look,
        selected: look.kind === kind ? look.id === id : id && (kind === "full_profile" || look.kind === "full_profile") ? false : look.selected,
      })));
      setLookMessage("Profile look saved.");
    }
    setLookBusy(false);
  }

  return <>
    <details className="box profile-list-controls compact-section" open={visibilityError ? true : undefined}>
      <summary className="box-title">Profile List Access</summary>
      <div className="box-body">
        <p className="section-intro">Lock full lists on your profile. Featured items stay visible; friends also follow your Settings privacy. Other pages are unaffected.</p>
        {visibilityError && <p className="error-text" role="alert">{visibilityError}</p>}
        {!visibility && !visibilityError && <p className="field-note" role="status">Loading list settings...</p>}
        {visibility && <div className="visibility-list">
          {lists.map((list) => <label className="visibility-row" key={list.key}>
            <span><strong>{list.label}</strong></span>
            <span className="visibility-switch"><input type="checkbox" checked={visibility[list.key]} disabled={!!savingList} onChange={(event) => void changeVisibility(list.key, event.target.checked)} /><span>{visibility[list.key] ? "Public" : "Locked"}</span></span>
          </label>)}
        </div>}
      </div>
    </details>
    <details className="box special-profile compact-section" open={specialError ? true : undefined}>
      <summary className="box-title">Special Profile Studio {specialAccess === null ? "" : specialAccess ? "· Unlocked" : "· Locked"}</summary>
      <div className="box-body">
        <div className="special-profile-heading"><span aria-hidden="true">✦</span><div><strong>{specialAccess === null ? "Checking access..." : specialAccess ? "Special access unlocked" : "Special access locked"}</strong><p>Choose from profile looks awarded to you.</p></div></div>
        {specialError && <p className="error-text" role="alert">{specialError}</p>}
        {specialAccess === false && <p className="field-note">A Founder can unlock this area for your account.</p>}
        {specialAccess && !looks && !specialError && <p className="field-note">Loading your looks...</p>}
        {looks && <>
          {looks.length === 0 && <p className="field-note">No special looks have been awarded to you yet.</p>}
          {(["banner", "full_profile"] as const).map((kind) => <div className="form-row" key={kind}>
            <label htmlFor={`special-look-${kind}`}>{kind === "banner" ? "Your unlocked banners" : "Your unlocked full profiles"}</label>
            <select id={`special-look-${kind}`} disabled={lookBusy} value={looks.find((look) => look.kind === kind && look.selected)?.id || ""}
              onChange={(event) => void selectLook(kind, event.target.value || null)}>
              <option value="">Original</option>
              {looks.filter((look) => look.kind === kind).map((look) => <option key={look.id} value={look.id}>{look.name}</option>)}
            </select>
            {looks.filter((look) => look.kind === kind).length === 0 && <p className="field-note">No {kind === "banner" ? "banners" : "full profiles"} unlocked yet.</p>}
            {looks.filter((look) => look.kind === kind).map((look) => <figure key={look.id}>
              {kind === "banner" ? <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={supabase.storage.from("special-profile-looks").getPublicUrl(look.image_path).data.publicUrl}
                alt={`${look.name} ${kind} preview`} style={{ maxWidth: "100%", maxHeight: 140, objectFit: "contain" }} />
              </> : look.theme && isCreatorTheme(look.theme) && look.banner_image_path ? <StylePreview
                theme={look.theme} showName={false} showLogo={false} rewardPreview
                backgroundImage={supabase.storage.from("special-profile-looks").getPublicUrl(look.image_path).data.publicUrl}
                bannerImage={supabase.storage.from("special-profile-looks").getPublicUrl(look.banner_image_path).data.publicUrl} />
                : <p className="error-text" role="alert">This full profile preview is unavailable. Please contact a Founder.</p>}
              <figcaption>{look.name}</figcaption>
            </figure>)}
          </div>)}
          {lookMessage && <p className="saved-message" role="status">{lookMessage} <Link href="/profile">View profile</Link></p>}
        </>}
        {isOwner && <p className="field-note"><Link href="/staff/profile-looks">Manage studio access and profile looks</Link></p>}
      </div>
    </details>
  </>;
}
