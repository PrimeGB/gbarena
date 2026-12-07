"use client";

import Link from "next/link";
import Image from "next/image";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useUser } from "../../../lib/useUser";
import { supabase } from "../../../lib/supabase";
import { isFounderProfile } from "../../../lib/profileGlow";
import AwardArt, { AWARD_CSS } from "../../awards/AwardArt";
import "../founder-glow.css";
import ProfileControls from "./ProfileControls";
import LinkedIds from "./LinkedIds";

type AppUser = { id: string; email?: string | null };

type FriendOption = {
  id: string;
  username: string;
  avatar_url: string | null;
};

type EarnedAward = {
  id: number;
  name: string;
  award_group: string;
  reason: string;
  revoked_at: string | null;
};

type EditTab = "main" | "awards" | "friends" | "settings";

type GamingIdentity = {
  provider: "steam" | "xbox" | "playstation";
  status: "pending" | "verified" | "failed" | "expired";
  verified_account_id: string | null;
  verified_at: string | null;
  verification_method: string | null;
};

function EditProfileContent() {
  return <EditProfileForm />;
}

function EditProfileForm() {
  const searchParams = useSearchParams();
  const { user, loading } = useUser();
  const currentUser = user as AppUser | null;
  const platformParam = searchParams.get("platform");
  const gamingAccountSectionRef = useRef<HTMLDivElement | null>(null);
  const gamingAccountIdInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<EditTab>(() => {
    const tab = searchParams.get("tab");
    return tab === "awards" || tab === "friends" || tab === "settings" ? tab : "main";
  });
  const [gamertagsOpen, setGamertagsOpen] = useState(() => searchParams.get("focus") === "gaming-account" || !!searchParams.get("steam_link") || !!searchParams.get("steam_error"));

  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [currentStatus, setCurrentStatus] = useState("Dynamic");
  const [profileGlow, setProfileGlow] = useState("On");
  const [isFounder, setIsFounder] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [location, setLocation] = useState("");
  const [initialLocation, setInitialLocation] = useState<string | null>(null);
  const [locationLocked, setLocationLocked] = useState(false);
  const [gtXbox, setGtXbox] = useState("");
  const [gtPlaystation, setGtPlaystation] = useState("");
  const [gtNintendo, setGtNintendo] = useState("");
  const [gtPc, setGtPc] = useState("");
  const [identityDisplayPreference, setIdentityDisplayPreference] = useState<"username" | "gamertag">("username");
  const [verifiedRosterGamertagAvailable, setVerifiedRosterGamertagAvailable] = useState(false);
  const [identities, setIdentities] = useState<GamingIdentity[]>([]);
  const [identityError, setIdentityError] = useState("");
  const [steamLinking, setSteamLinking] = useState(false);
  const [steamError] = useState(() => {
    const error = searchParams.get("steam_error");
    if (!error) return "";
    if (error === "account_already_linked") return "This Steam account is already linked to another GameBattles account.";
    if (error === "unavailable") return "Steam verification is unavailable. Please try again.";
    return "Steam sign-in could not be verified. Please try again.";
  });
  const [displayAwards, setDisplayAwards] = useState<string[]>([]);
  const [earnedAwards, setEarnedAwards] = useState<EarnedAward[]>([]);
  const [awardsReady, setAwardsReady] = useState(false);
  const [awardSaveStatus, setAwardSaveStatus] = useState<{ state: "idle" | "saving" | "saved" | "error"; message: string }>({ state: "idle", message: "" });
  const awardsDraft = useRef<string[]>([]);
  const savedAwardSlots = useRef<string[]>([]);
  const awardSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const awardSaveVersion = useRef(0);
  const [dragSource, setDragSource] = useState<{ from: "pool" | "slot"; key: string } | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null);
  const [friendsCount, setFriendsCount] = useState(0);
  const [friends, setFriends] = useState<FriendOption[]>([]);
  const [displayFriends, setDisplayFriends] = useState<string[]>([]);
  const [friendDrag, setFriendDrag] = useState<{ from: "pool" | "slot"; key: string } | null>(null);
  const [friendOver, setFriendOver] = useState<number | null>(null);
  const [friendsMessage, setFriendsMessage] = useState("");
  const [savingFriends, setSavingFriends] = useState(false);
  const [friendsReady, setFriendsReady] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [secondaryEmail, setSecondaryEmail] = useState("");
  const [privateProfileReady, setPrivateProfileReady] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [settingsMessage, setSettingsMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [statsPublic, setStatsPublic] = useState(true);
  const [friendsPublic, setFriendsPublic] = useState(true);
  const [friendsPrivacyReady, setFriendsPrivacyReady] = useState(false);
  const [savingFriendsPrivacy, setSavingFriendsPrivacy] = useState(false);
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [hasChanges, setHasChanges] = useState(false);
  const [savedMessage, setSavedMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [legacyIdsReady, setLegacyIdsReady] = useState(false);

  useEffect(() => {
    if (platformParam !== "ea" && platformParam !== "pc") return;
    if (searchParams.get("focus") !== "gaming-account" || loading) return;

    const frame = requestAnimationFrame(() => {
      gamingAccountSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      gamingAccountIdInputRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [searchParams, loading, platformParam]);

  useEffect(() => {
    function warnBeforeLeave(event: BeforeUnloadEvent) {
      if (!hasChanges && awardSaveStatus.state !== "saving" && !(awardsReady && awardSaveStatus.state === "error")) return;
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", warnBeforeLeave);
    return () => window.removeEventListener("beforeunload", warnBeforeLeave);
  }, [hasChanges, awardSaveStatus.state, awardsReady]);

  function markChanged() {
    setHasChanges(true);
    setSavedMessage("");
  }

  useEffect(() => {
    async function loadProfileAndRelations() {
      if (!currentUser?.id) return;

      setPrivateProfileReady(false);
      setLegacyIdsReady(false);
      setSecondaryEmail("");
      try {
        const { data: profileData, error: profileError } = await supabase
          .from("profiles")
          .select(
            `username,role,profile_glow,profile_status_private,avatar_url,logo_url,location,location_locked,display_awards,identity_display_preference`
          )
          .eq("id", currentUser.id)
          .maybeSingle();

        if (profileError) throw new Error(`Profile could not be loaded: ${profileError.message}`);
        const { data: legacyRows, error: legacyError } = await supabase.rpc("gb_my_legacy_profile_ids");
        if (legacyError || (profileData && !legacyRows?.[0])) {
          throw new Error(`Gaming IDs could not be loaded${legacyError ? `: ${legacyError.message}` : "."}`);
        }
        const legacyIds = legacyRows?.[0];
        setGtXbox(legacyIds?.gt_xbox || "");
        setGtPlaystation(legacyIds?.gt_playstation || "");
        setGtNintendo(legacyIds?.gt_nintendo || "");
        setGtPc(legacyIds?.gt_pc || "");
        setLegacyIdsReady(true);

        let loadedAwards: EarnedAward[] = [];
        let awardsError = "";
        if (profileData?.username && !awardsError) {
          const { data: awardRows, error: historyError } = await supabase.rpc("staff_player_award_history", {
            target_username: profileData.username,
          });
          awardsError = historyError?.message || "";
          loadedAwards = ((awardRows || []) as EarnedAward[]).filter((award) => !award.revoked_at);
          setEarnedAwards(loadedAwards);
        } else if (!awardsError) {
          awardsError = "Your profile could not be found.";
        }
        if (awardsError) setAwardSaveStatus({ state: "error", message: `Awards could not be loaded: ${awardsError}` });

        if (profileData) {
          setProfileGlow(profileData.profile_glow || "On");
          setCurrentStatus(profileData.profile_status_private ? "Private" : "Dynamic");
          setIsFounder(isFounderProfile(profileData.role, profileData.username));
          setIsOwner(profileData.role === "owner");
          setAvatarPreview(profileData.logo_url || profileData.avatar_url || null);
          setInitialLocation(profileData.location || "");
          setLocation(profileData.location || "");
          setLocationLocked(!!profileData.location_locked && !!profileData.location?.trim());
          setIdentityDisplayPreference(profileData.identity_display_preference === "gamertag" ? "gamertag" : "username");
          const hasSavedSlots = Array.isArray(profileData.display_awards);
          const saved = hasSavedSlots ? (profileData.display_awards as string[]) : [];
          const resolved = saved
            .map((entry) => loadedAwards.find((a) => String(a.id) === entry || a.name === entry))
            .filter((a): a is EarnedAward => !!a)
            .map((a) => String(a.id));
          const unique = Array.from(new Set(resolved)).slice(0, 6);
          const slots = hasSavedSlots ? unique : loadedAwards.slice(0, 6).map((a) => String(a.id));
          savedAwardSlots.current = saved;
          awardsDraft.current = slots;
          setDisplayAwards(slots);
          setAwardsReady(!awardsError);
        }

        const { data: identityRows, error: identitiesError } = await supabase
          .from("gaming_identity_links")
          .select("provider,status,verified_account_id,verified_at,verification_method")
          .eq("user_id", currentUser.id);
        if (identitiesError) setIdentityError(`Verified accounts could not be loaded: ${identitiesError.message}`);
        else setIdentities((identityRows || []) as GamingIdentity[]);

        const { data: canDisplayGamertag, error: displayError } = await supabase.rpc("gb_my_verified_roster_gamertag_available");
        if (displayError) {
          setIdentityError(`Gamertag display availability could not be loaded: ${displayError.message}`);
          setVerifiedRosterGamertagAvailable(false);
        } else {
          setVerifiedRosterGamertagAvailable(canDisplayGamertag === true);
        }

        const { data: privateRows, error: privateError } = await supabase
          .rpc("gb_private_profile", { p_user_id: currentUser.id });
        if (privateError || !privateRows?.[0]) {
          setSettingsMessage({ ok: false, text: `Private profile details could not be loaded${privateError ? `: ${privateError.message}` : "."}` });
        } else {
          setSecondaryEmail(privateRows[0].secondary_email || "");
          setPrivateProfileReady(true);
        }

        const { data: settingsRow, error: settingsError } = await supabase
          .from("profiles")
          .select("stats_public,email_notifications")
          .eq("id", currentUser.id)
          .maybeSingle();
        if (settingsError || !settingsRow) {
          setSettingsMessage({ ok: false, text: `Profile settings could not be loaded${settingsError ? `: ${settingsError.message}` : "."}` });
        } else {
          setEmailNotifications(settingsRow.email_notifications !== false);
          setStatsPublic(settingsRow.stats_public !== false);
        }

        const { data: privacyRow, error: privacyError } = await supabase
          .from("profiles")
          .select("friends_public")
          .eq("id", currentUser.id)
          .maybeSingle();
        if (privacyError || !privacyRow) {
          setSettingsMessage({ ok: false, text: `Friends privacy could not be loaded${privacyError ? `: ${privacyError.message}` : "."}` });
        } else {
          setFriendsPublic(privacyRow.friends_public);
          setFriendsPrivacyReady(true);
        }

        const { data: friendPrefs, error: friendPrefsError } = await supabase.rpc("gb_profile_friends", { p_user: currentUser.id });
        if (friendPrefsError || !friendPrefs) {
          setFriendsMessage(`Could not load top friends${friendPrefsError ? `: ${friendPrefsError.message}` : "."}`);
          return;
        }
        const loadedFriends: FriendOption[] = (friendPrefs.friends || []).map((f: { id: string; username: string | null; avatar_url: string | null }) => ({
          id: f.id,
          username: f.username || "Unknown Player",
          avatar_url: f.avatar_url || null,
        }));
        setFriendsCount(loadedFriends.length);
        setFriends(loadedFriends);
        const savedFriends: string[] | null = Array.isArray(friendPrefs.top_ids) ? friendPrefs.top_ids : null;
        setDisplayFriends(savedFriends === null
          ? loadedFriends.slice(0, 4).map((f) => f.id)
          : Array.from(new Set(savedFriends.filter((id) => loadedFriends.some((f) => f.id === id)))).slice(0, 4));
        setFriendsReady(true);
      } catch (err) {
        console.error("Profile could not be loaded:", err);
        const detail = err instanceof Error ? err.message : "Profile details could not be loaded. Please try again.";
        setSettingsMessage({ ok: false, text: detail });
        setSavedMessage(detail);
        setAwardSaveStatus({ state: "error", message: "Profile details could not be loaded. Please try again." });
        setFriendsMessage("Could not load profile details. Please try again.");
      }
    }

    if (!loading) loadProfileAndRelations();
  }, [loading, currentUser?.id]);

  async function linkWithSteam() {
    if (hasChanges && !window.confirm("You have unsaved changes. Continue to Steam without saving?")) return;
    setSteamLinking(true);
    setIdentityError("");
    try {
      const { data: { session }, error } = await supabase.auth.getSession();
      if (error || !session?.access_token) throw new Error("Please sign in again before linking Steam.");
      const response = await fetch("/api/steam/login", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url) {
        if (result.error === "already_linked") throw new Error("A verified Steam account is already linked.");
        throw new Error("Steam verification could not be started. Please try again.");
      }
      const destination = new URL(result.url);
      if (destination.origin !== "https://steamcommunity.com" || destination.pathname !== "/openid/login") {
        throw new Error("Steam verification returned an invalid destination.");
      }
      window.location.assign(destination.href);
    } catch (error) {
      setIdentityError(error instanceof Error ? error.message : "Steam verification could not be started.");
      setSteamLinking(false);
    }
  }

  async function unlinkSteam() {
    setSteamLinking(true);
    setIdentityError("");
    try {
      const { data: { session }, error } = await supabase.auth.getSession();
      if (error || !session?.access_token) throw new Error("Please sign in again before unlinking Steam.");
      const response = await fetch("/api/steam/login", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!response.ok) throw new Error("Steam could not be unlinked. Please try again.");
      setIdentities((previous) => previous.map((identity) => identity.provider === "steam"
        ? { ...identity, status: "expired", verified_account_id: null, verified_at: null, verification_method: null }
        : identity));
      const { data: available, error: availabilityError } = await supabase.rpc("gb_my_verified_roster_gamertag_available");
      setVerifiedRosterGamertagAvailable(!availabilityError && available === true);
      if (availabilityError) setIdentityError(`Steam was unlinked, but gamertag display availability could not be loaded: ${availabilityError.message}`);
    } catch (error) {
      setIdentityError(error instanceof Error ? error.message : "Steam could not be unlinked.");
    } finally {
      setSteamLinking(false);
    }
  }

  function handleAvatarChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setAvatarPreview(URL.createObjectURL(file));
    setAvatarFile(file);
    markChanged();
  }

  function handleNavClick(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
    if (hasChanges || awardSaveStatus.state === "saving" || (awardsReady && awardSaveStatus.state === "error")) {
      const confirmLeave = window.confirm("Please save changes first. Leave without saving?");
      if (!confirmLeave) {
        event.preventDefault();
        return;
      }
    }

    window.location.href = href;
  }

  function handleTabChange(tab: EditTab) {
    if (hasChanges || awardSaveStatus.state === "saving" || (awardsReady && awardSaveStatus.state === "error")) {
      const confirmSwitch = window.confirm("Please save changes first. Switch sections without saving?");
      if (!confirmSwitch) return;
    }

    setActiveTab(tab);
  }

  function awardKey(award: EarnedAward) {
    return String(award.id);
  }

  function saveAwardSlots(next: string[]) {
    if (!currentUser || !awardsReady) return;
    awardsDraft.current = next;
    setDisplayAwards(next);
    setAwardSaveStatus({ state: "saving", message: "Saving awards..." });
    const version = ++awardSaveVersion.current;
    awardSaveQueue.current = awardSaveQueue.current.then(async () => {
      try {
        const { data, error } = await supabase.rpc("gb_save_profile_award_slots", {
          p_expected: savedAwardSlots.current,
          p_awards: next,
        });
        if (error) throw new Error(error.message);
        if (!Array.isArray(data)) throw new Error("The server did not return the saved awards.");
        savedAwardSlots.current = data;
        if (version === awardSaveVersion.current) {
          awardsDraft.current = data;
          setDisplayAwards(data);
          setAwardSaveStatus({ state: "saved", message: "Awards saved." });
        }
      } catch (error) {
        if (version === awardSaveVersion.current) {
          const message = error instanceof Error ? error.message : "Please try again.";
          setAwardSaveStatus({ state: "error", message: `Awards could not be saved: ${message}` });
        }
      }
    });
  }

  function placeAward(key: string, slotIndex: number, fromSlot: number | null) {
    const next = [...awardsDraft.current];
    if (fromSlot !== null) {
      const target = Math.min(slotIndex, next.length - 1);
      [next[fromSlot], next[target]] = [next[target], next[fromSlot]];
    } else {
      const existing = next.indexOf(key);
      if (existing !== -1) next.splice(existing, 1);
      if (slotIndex >= next.length) next.push(key);
      else next[slotIndex] = key;
    }
    saveAwardSlots(next.slice(0, 6));
  }

  function removeAwardAt(slotIndex: number) {
    saveAwardSlots(awardsDraft.current.filter((_, i) => i !== slotIndex));
  }

  function addAwardToFirstSlot(key: string) {
    if (awardsDraft.current.includes(key) || awardsDraft.current.length >= 6) return;
    saveAwardSlots([...awardsDraft.current, key]);
  }

  function handleSlotDrop(slotIndex: number) {
    if (dragSource) {
      if (dragSource.from === "slot") {
        const fromIndex = awardsDraft.current.indexOf(dragSource.key);
        if (fromIndex !== -1 && fromIndex !== slotIndex) placeAward(dragSource.key, slotIndex, fromIndex);
      } else {
        placeAward(dragSource.key, slotIndex, null);
      }
    }
    setDragSource(null);
    setDragOverSlot(null);
  }

  function changeFriends(next: string[]) {
    setDisplayFriends(next.slice(0, 4));
    setFriendsMessage("");
    setHasChanges(true);
  }

  function dropFriend(slotIndex: number) {
    if (friendDrag) {
      const next = [...displayFriends];
      if (friendDrag.from === "slot") {
        const fromIndex = next.indexOf(friendDrag.key);
        const target = Math.min(slotIndex, next.length - 1);
        if (fromIndex !== -1 && fromIndex !== target) {
          [next[fromIndex], next[target]] = [next[target], next[fromIndex]];
        }
      } else {
        const existing = next.indexOf(friendDrag.key);
        if (existing !== -1) next.splice(existing, 1);
        if (slotIndex >= next.length) next.push(friendDrag.key);
        else next[slotIndex] = friendDrag.key;
      }
      changeFriends(next);
    }
    setFriendDrag(null);
    setFriendOver(null);
  }

  async function saveFriends() {
    if (!currentUser) return;
    setSavingFriends(true);
    setFriendsMessage("");
    const { data, error } = await supabase
      .from("profiles")
      .update({ display_friends: displayFriends })
      .eq("id", currentUser.id)
      .select("id")
      .maybeSingle();
    setSavingFriends(false);
    if (error || !data) {
      console.error("Top friends save error:", error);
      setFriendsMessage("Could not save top friends. Please try again.");
      return;
    }
    setHasChanges(false);
    setFriendsMessage("Top friends saved.");
  }

  async function toggleStatsPublic(next: boolean) {
    if (!currentUser) return;
    setStatsPublic(next);
    setSettingsMessage(null);
    const { error } = await supabase.from("profiles").update({ stats_public: next }).eq("id", currentUser.id);
    if (error) {
      setStatsPublic(!next);
      setSettingsMessage({ ok: false, text: "Could not update stats visibility. Please try again." });
      return;
    }
    setSettingsMessage({ ok: true, text: next ? "Your stats are now public." : "Your stats are now private." });
  }

  async function toggleFriendsPublic(next: boolean) {
    if (!currentUser || savingFriendsPrivacy) return;
    setSavingFriendsPrivacy(true);
    setSettingsMessage(null);
    const { data, error } = await supabase.from("profiles").update({ friends_public: next }).eq("id", currentUser.id).select("id").maybeSingle();
    if (error || !data) {
      setSettingsMessage({ ok: false, text: error ? `Friends privacy could not be updated: ${error.message}` : "Friends privacy could not be updated. Please refresh and try again." });
    } else {
      setFriendsPublic(next);
      setSettingsMessage({ ok: true, text: next ? "Your friends list is now public." : "Your friends list is now private." });
    }
    setSavingFriendsPrivacy(false);
  }

  async function toggleEmailNotifications(next: boolean) {
    if (!currentUser) return;
    setEmailNotifications(next);
    setSettingsMessage(null);
    const { error } = await supabase.from("profiles").update({ email_notifications: next }).eq("id", currentUser.id);
    if (error) {
      setEmailNotifications(!next);
      setSettingsMessage({ ok: false, text: "Could not update email notifications. Please try again." });
      return;
    }
    setSettingsMessage({ ok: true, text: next ? "Email notifications turned on." : "Email notifications turned off." });
  }

  async function linkSecondEmail() {
    const email = newEmail.trim().toLowerCase();
    if (!currentUser || !privateProfileReady || secondaryEmail) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setSettingsMessage({ ok: false, text: "Enter a valid email address." });
      return;
    }
    if (email === (currentUser.email || "").toLowerCase()) {
      setSettingsMessage({ ok: false, text: "That is already your primary email." });
      return;
    }
    if (!window.confirm(`Link ${email} to your account? It cannot be changed or removed afterwards.`)) return;
    setSettingsBusy(true);
    setSettingsMessage(null);
    const { data, error } = await supabase
      .from("profiles")
      .update({ secondary_email: email })
      .eq("id", currentUser.id)
      .select("id")
      .maybeSingle();
    setSettingsBusy(false);
    if (error || !data) {
      setSettingsMessage({
        ok: false,
        text: error?.code === "23505" ? "That email is already linked to another account." : "Could not link this email. Please try again.",
      });
      return;
    }
    setSecondaryEmail(email);
    setNewEmail("");
    setSettingsMessage({ ok: true, text: "Second email linked." });
  }

  async function changePassword() {
    if (newPassword.length < 8) {
      setSettingsMessage({ ok: false, text: "Password must be at least 8 characters." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setSettingsMessage({ ok: false, text: "Passwords do not match." });
      return;
    }
    setSettingsBusy(true);
    setSettingsMessage(null);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setSettingsBusy(false);
    if (error) {
      setSettingsMessage({ ok: false, text: error.message });
      return;
    }
    setNewPassword("");
    setConfirmPassword("");
    setSettingsMessage({ ok: true, text: "Password updated." });
  }

  function handleSave() {
    saveProfile();
  }

  async function saveProfile() {
    if (!currentUser) return;
    if (!legacyIdsReady) {
      setSavedMessage("Save failed: gaming IDs could not be loaded. Please reload and try again.");
      return;
    }
    setSaving(true);
    setSavedMessage("");

    try {
      let avatarUrl: string | null = null;

      if (avatarFile) {
        const ext = avatarFile.name.split(".").pop() || "png";
        const path = `${currentUser.id}/avatars/avatar-${Date.now()}.${ext}`;

        const { error: avatarUploadError } = await supabase.storage
          .from("avatars")
          .upload(path, avatarFile, { cacheControl: "3600", upsert: true });

        if (avatarUploadError) throw new Error("Avatar upload failed: " + avatarUploadError.message);

        const { data: avatarPublicData } = supabase.storage.from("avatars").getPublicUrl(path);
        avatarUrl = avatarPublicData.publicUrl;
      }

      const updateData: {
        profile_glow: string | null;
        profile_status_private: boolean;
        gt_xbox: string | null;
        gt_playstation: string | null;
        gt_nintendo: string | null;
        gt_pc: string | null;
        identity_display_preference: "username" | "gamertag";
        avatar_url?: string;
        logo_url?: null;
        location?: string | null;
        location_locked?: boolean;
      } = {
        profile_glow: profileGlow || null,
        profile_status_private: currentStatus === "Private",
        gt_xbox: gtXbox || null,
        gt_playstation: gtPlaystation || null,
        gt_nintendo: gtNintendo || null,
        gt_pc: gtPc || null,
        identity_display_preference: identityDisplayPreference,
      };

      if (avatarUrl) {
        updateData.avatar_url = avatarUrl;
        updateData.logo_url = null;
      }

      const shouldLockLocation = !initialLocation?.trim() && !!location.trim();
      if (shouldLockLocation) {
        updateData.location = location;
        updateData.location_locked = true;
      }

      const { data: updated, error } = await supabase.from("profiles")
        .update(updateData).eq("id", currentUser.id).select("id").maybeSingle();
      if (error) throw error;
      if (!updated) {
        const { error: insertError } = await supabase.from("profiles").insert({ id: currentUser.id, ...updateData });
        if (insertError) throw insertError;
      }

      setHasChanges(false);
      setSavedMessage("Profile saved.");
      if (shouldLockLocation) {
        setInitialLocation(location);
        setLocationLocked(true);
      }
    } catch (err) {
      console.error("Profile save error:", err);
      const message = err && typeof err === "object" && "message" in err && typeof err.message === "string"
        ? err.message
        : String(err);
      setSavedMessage("Save failed: " + message);
    }

    setSaving(false);
  }

  if (loading) return <div className="profile-loading">Loading edit profile.</div>;

  if (!currentUser) {
    return <div className="profile-loading">You must be logged in to edit your profile.</div>;
  }

  return (
    <>
      <style>{AWARD_CSS}</style>
      <style>{`
        *{ margin:0; padding:0; box-sizing:border-box; }

        body{
          background:#000;
          font-family:Tahoma,Verdana,Arial,sans-serif;
          color:#d7e2ee;
        }

        a{text-decoration:none;}
        button,input,select,textarea{font-family:Tahoma,Verdana,Arial,sans-serif;}

        .profile-loading{
          min-height:100vh;
          background:#000;
          color:#fff;
          padding:30px;
        }

        .page{
          min-height:100vh;
          background:#000;
          color:#d7e2ee;
          font-size:13px;
          padding-bottom:6px;
        }

        .wrapper{
          width:1040px;
          margin:0 auto;
          box-shadow:-18px 0 35px rgba(40,120,255,.22),18px 0 35px rgba(40,120,255,.22);
        }

        .top-strip{
          height:22px;
          background:linear-gradient(to bottom,#13304b,#060d14);
          border-bottom:1px solid #214d73;
          display:flex;
          align-items:center;
          justify-content:flex-end;
          padding:0 12px;
        }

        .top-strip a{
          color:#d7eaff;
          font-size:11px;
          font-weight:bold;
          margin-left:14px;
        }

        .header{
          height:82px;
          background:linear-gradient(to bottom,#0d2234,#07111b);
          border-left:1px solid #214d73;
          border-right:1px solid #214d73;
          border-bottom:2px solid #2f6f9f;
          display:flex;
          align-items:center;
          padding:0 14px;
        }

        .logo-box{
          height:62px;
          width:510px;
          background:linear-gradient(to bottom,#102841,#07111b);
          border:1px solid #2f6f9f;
          display:flex;
          align-items:center;
          padding:0 18px;
          box-shadow:inset 0 0 12px rgba(0,0,0,.65);
        }

        .logo-emblem{
          width:48px;
          height:48px;
          object-fit:contain;
          flex:none;
          margin-right:12px;
        }

        .logo-text{
          color:#f4f8ff;
          font-size:40px;
          font-weight:bold;
          letter-spacing:-2px;
          line-height:34px;
          font-style:italic;
        }

        .logo-sub{
          color:#4daeff;
          font-size:10px;
          font-weight:bold;
          letter-spacing:5px;
          margin-top:4px;
        }

        .title-bar{
          margin-top:5px;
          height:56px;
          background:linear-gradient(to bottom,#15324b,#091521);
          border:1px solid #2f6f9f;
          display:flex;
          align-items:center;
          padding:0 14px;
        }

        .title-main{
          color:#f2c14e;
          font-size:24px;
          font-weight:bold;
          text-transform:uppercase;
        }

        .title-sub{
          color:#a9c3db;
          font-size:12px;
          margin-top:3px;
        }

        .nav{
          height:36px;
          background:linear-gradient(to bottom,#10283d,#07111b);
          border-left:1px solid #244b70;
          border-right:1px solid #244b70;
          border-bottom:1px solid #2f6f9f;
          display:flex;
          align-items:center;
          padding:0 12px;
          margin-top:5px;
        }

        .nav a,.nav button{
          color:#d7eaff;
          font-size:12px;
          font-weight:bold;
          text-transform:uppercase;
          margin-right:14px;
          background:none;
          border:none;
          cursor:pointer;
        }

        .nav a:hover,.nav button:hover,.nav .active{
          color:#f2c14e;
        }

        .edit-grid{
          margin-top:6px;
          display:grid;
          grid-template-columns:280px 1fr;
          gap:6px;
        }

        .box{
          background:#07111b;
          border:1px solid #244b70;
          margin-bottom:6px;
        }

        .box-title{
          height:28px;
          background:linear-gradient(to bottom,#15324b,#091521);
          border-bottom:1px solid #244b70;
          color:#fff;
          display:flex;
          align-items:center;
          padding-left:10px;
          font-size:12px;
          font-weight:bold;
          text-transform:uppercase;
        }

        .box-body{
          padding:10px;
          font-size:13px;
          line-height:18px;
        }

        .editor-box{
          width:100%;
          height:145px;
          background:#050c14;
          border:1px solid #244b70;
          display:flex;
          align-items:center;
          justify-content:center;
          color:#8aa7c0;
          font-size:13px;
          font-weight:bold;
          overflow:hidden;
          cursor:pointer;
        }

        .editor-box:hover{
          border-color:#f2c14e;
          color:#f2c14e;
        }

        .editor-box img{
          width:100%;
          height:100%;
          object-fit:contain;
        }

        .editor-box input{ display:none; }

        .edit-button{
          margin-top:8px;
          height:34px;
          width:100%;
          background:linear-gradient(to bottom,#1d5d90,#0a1f33);
          border:1px solid #4daeff;
          color:#fff;
          font-size:12px;
          font-weight:bold;
          text-transform:uppercase;
          cursor:pointer;
          display:flex;
          align-items:center;
          justify-content:center;
        }

        .edit-button:hover{
          color:#f2c14e;
          border-color:#f2c14e;
        }

        .edit-button input{ display:none; }

        .profile-preview{
          height:86px;
          background:linear-gradient(to bottom,#102841,#07111b);
          border:1px solid #2f6f9f;
          display:flex;
          align-items:center;
          padding:10px;
          margin-top:8px;
        }

        .avatar-mini{
          width:58px;
          height:58px;
          border-radius:9px;
          background:#050c14;
          border:2px solid #74b4e6;
          display:flex;
          align-items:center;
          justify-content:center;
          overflow:hidden;
          margin-right:12px;
          color:#8aa7c0;
          font-size:10px;
          font-weight:bold;
        }

        .avatar-mini img{
          width:100%;
          height:100%;
          object-fit:contain;
        }

        .preview-name{
          color:#f2c14e;
          font-size:17px;
          font-weight:bold;
          text-transform:uppercase;
        }

        .preview-sub{
          color:#a9c3db;
          font-size:11px;
          margin-top:3px;
        }

        .help-text{
          color:#a9c3db;
          font-size:12px;
          margin-top:8px;
        }

        .form-row{ margin-bottom:12px; }

        .form-row label{
          display:block;
          color:#f2c14e;
          font-size:12px;
          font-weight:bold;
          text-transform:uppercase;
          margin-bottom:5px;
        }

        .form-row input,
        .form-row select,
        .form-row textarea{
          width:100%;
          background:#050c14;
          border:1px solid #244b70;
          color:#fff;
          padding:9px;
          font-size:13px;
        }

        .form-row textarea{
          min-height:130px;
          resize:vertical;
        }

        .field-note{
          color:#8aa7c0;
          font-size:11px;
          margin-top:5px;
        }

        .error-text{
          color:#ff7777;
          font-size:11px;
          margin-top:5px;
          font-weight:bold;
        }

        .save-row{
          display:flex;
          align-items:center;
          gap:12px;
          margin-top:4px;
        }

        .save-button{
          width:180px;
          height:36px;
          background:linear-gradient(to bottom,#1d5d90,#0a1f33);
          border:1px solid #4daeff;
          color:#fff;
          font-size:12px;
          font-weight:bold;
          text-transform:uppercase;
          cursor:pointer;
        }

        .save-button:hover{
          color:#f2c14e;
          border-color:#f2c14e;
        }

        .saved-message{
          color:#00ff88;
          font-size:12px;
          font-weight:bold;
        }

        .warning-message{
          color:#f2c14e;
          font-size:12px;
          font-weight:bold;
        }

        .notice{
          background:#050c14;
          border:1px solid #244b70;
          padding:10px;
          color:#d7e2ee;
          margin-bottom:10px;
        }

        .manage-grid{
          display:grid;
          grid-template-columns:repeat(4,1fr);
          gap:8px;
        }

        .manage-card{
          min-height:92px;
          background:#050c14;
          border:1px solid #244b70;
          display:flex;
          align-items:center;
          justify-content:center;
          text-align:center;
          color:#d7eaff;
          font-size:12px;
          font-weight:bold;
          padding:8px;
        }

        .manage-card.top{
          border-color:#f2c14e;
          color:#f2c14e;
          box-shadow:0 0 10px rgba(242,193,78,.35);
        }

        .footer{
          margin-top:5px;
          height:24px;
          background:#07111b;
          border:1px solid #244b70;
          display:flex;
          align-items:center;
          justify-content:center;
          color:#a9c3db;
          font-size:11px;
        }

        /* Modern layout overrides */
        .wrapper{ width:min(1100px,100%); border-radius:0 0 10px 10px; }
        .logo-box{ width:auto; max-width:100%; border-radius:8px; }
        .title-bar{ height:auto; padding:14px 20px; border-radius:8px; }
        .nav{
          height:auto;
          flex-wrap:wrap;
          gap:6px;
          padding:8px 12px;
          border-radius:8px;
        }
        .nav a,.nav button{
          margin:0;
          padding:7px 14px;
          border-radius:999px;
          border:1px solid transparent;
          background:rgba(255,255,255,.04);
        }
        .nav a:hover,.nav button:hover{ background:rgba(77,174,255,.15); }
        .nav button.active{
          background:rgba(242,193,78,.15);
          border-color:#f2c14e;
          color:#f2c14e;
        }
        .edit-grid{
          grid-template-columns:300px minmax(0,1fr);
          gap:16px;
          margin-top:14px;
          padding:0 8px;
          align-items:start;
        }
        .edit-grid aside{ position:sticky; top:12px; }
        .box{ border-radius:10px; overflow:hidden; margin-bottom:16px; }
        .box-title{ height:38px; padding-left:16px; font-size:13px; letter-spacing:.5px; }
        .box-body{ padding:16px; }
        .editor-box{ height:170px; border-radius:8px; }
        .edit-button{ height:38px; border-radius:8px; }
        .profile-preview{ height:auto; border-radius:8px; padding:12px; }
        .form-grid{
          display:grid;
          grid-template-columns:1fr 1fr;
          column-gap:18px;
          row-gap:4px;
        }
        .form-grid .form-row:has(textarea),
        .form-grid .form-row:has(input + input),
        .form-grid .save-row{ grid-column:1 / -1; }
        .form-row{ margin-bottom:14px; }
        .form-row input,.form-row select,.form-row textarea{
          border-radius:8px;
          padding:10px 12px;
        }
        .form-row input:focus,.form-row select:focus,.form-row textarea:focus{
          outline:none;
          border-color:#4daeff;
          box-shadow:0 0 0 2px rgba(77,174,255,.25);
        }
        .form-row input + input{ margin-top:8px; }
        .save-button{ border-radius:8px; height:40px; }
        .notice{ border-radius:8px; }
        .manage-card{ border-radius:8px; }
        .footer{ margin-top:16px; }

        .award-slots{ display:grid; grid-template-columns:repeat(6,1fr); gap:10px; margin-bottom:14px; }
        .award-slot{
          position:relative; min-height:170px; padding:22px 6px 8px;
          background:#050c14; border:2px dashed #244b70; border-radius:10px;
          display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center;
          transition:border-color .15s, background .15s;
        }
        .award-slot.filled{ border-style:solid; border-color:#2f6f9f; cursor:grab; }
        .award-slot.over{ border-color:#f2c14e; background:rgba(242,193,78,.08); }
        .slot-number{
          position:absolute; top:6px; left:8px; font-size:11px; font-weight:bold; color:#f2c14e;
        }
        .slot-empty{ color:#5f7e9c; font-size:11px; }
        .slot-art{ display:flex; align-items:flex-end; justify-content:center; pointer-events:none; }
        .slot-art .award-art,.slot-art .award-sprite{ width:auto; max-width:100%; }
        .slot-name{ font-size:11px; color:#b9cde0; margin-top:6px; line-height:1.2; overflow-wrap:anywhere; }
        .slot-remove{
          position:absolute; top:4px; right:6px; width:20px; height:20px; line-height:18px;
          border-radius:50%; border:1px solid #244b70; background:#0a1a2a; color:#d7eaff; cursor:pointer;
        }
        .slot-remove:hover{ color:#ff7777; border-color:#ff7777; }
        .award-pool{ display:grid; grid-template-columns:repeat(auto-fill,minmax(120px,1fr)); gap:10px; }
        .pool-award{
          position:relative; padding:10px 6px; background:#050c14; border:1px solid #244b70;
          border-radius:10px; text-align:center; cursor:grab;
        }
        .pool-award:hover{ border-color:#f2c14e; }
        .pool-award.used{ opacity:.55; }
        .pool-badge{ font-size:10px; color:#00ff88; font-weight:bold; margin-top:4px; }
        .friend-slots{ display:grid; grid-template-columns:repeat(4,1fr); gap:10px; margin-bottom:14px; }
        .friend-avatar{
          width:64px; height:64px; border-radius:50%; overflow:hidden; margin:0 auto;
          background:radial-gradient(circle at 30% 25%,#245f94,#0a1521 80%); border:2px solid #3b86c4;
          display:flex; align-items:center; justify-content:center;
          font-weight:bold; font-size:18px; color:#f2c14e; pointer-events:none;
        }
        .friend-avatar img{ width:100%; height:100%; object-fit:cover; }

        .page{ background:radial-gradient(ellipse at 50% 0,#173651 0,#07111d 46%,#03080e 100%); padding:22px 16px 50px; }
        .wrapper{ width:min(1120px,100%); box-shadow:none; }
        .header{ height:auto; min-height:72px; padding:0 6px 16px; background:transparent; border:0; }
        .logo-box{ height:auto; padding:0; background:transparent; border:0; box-shadow:none; }
        .logo-text{ font-size:32px; line-height:30px; }
        .title-bar{ position:relative; overflow:hidden; min-height:0; margin:0; padding:18px 24px; border:1px solid #285577; border-radius:14px 14px 0 0; background:linear-gradient(100deg,rgba(13,54,85,.97),rgba(6,23,39,.94)),url('/hex-grid.svg') center/420px; }
        .title-bar:after{ content:""; position:absolute; inset:0; opacity:.17; pointer-events:none; background:url('/hex-grid.svg') right center/420px; }
        .title-bar > div{ position:relative; z-index:1; }
        .title-main{ font-size:27px; color:#fff; letter-spacing:.02em; }
        .title-sub{ color:#bdd3e4; margin-top:8px; line-height:1.5; }
        .profile-back{ display:inline-block; margin-bottom:11px; color:#91c9ef; font-size:12px; font-weight:bold; }
        .profile-back:hover{ color:#fff; }
        .nav{ margin:0; padding:10px 18px; border:1px solid #285577; border-top:0; border-radius:0 0 14px 14px; background:#0a1a29; gap:7px; }
        .nav button{ min-height:38px; padding:8px 16px; background:transparent; border-radius:7px; color:#a9c1d5; }
        .nav button.active{ color:#fff; border-color:#397eaa; background:linear-gradient(135deg,#245a80,#14344d); }
        .edit-grid{ grid-template-columns:280px minmax(0,1fr); gap:20px; margin-top:20px; padding:0; }
        .box{ background:linear-gradient(150deg,#10283a,#0a1724 70%); border:1px solid #28465c; border-radius:14px; box-shadow:0 10px 30px #0003; margin-bottom:18px; }
        .box-title{ height:auto; min-height:55px; padding:16px 20px; background:transparent; border-bottom:1px solid #294457; color:#f1f7fc; font-size:13px; letter-spacing:.08em; }
        .box-body{ padding:20px; }
        details.compact-section > summary{ cursor:pointer; list-style:none; display:flex; justify-content:space-between; gap:12px; }
        details.compact-section > summary::-webkit-details-marker{ display:none; }
        details.compact-section > summary::after{ content:"+"; color:#8cccff; font-size:20px; }
        details.compact-section[open] > summary::after{ content:"−"; }
        details.compact-section:not([open]) > summary{ border-bottom:0; }
        details.compact-section > summary:focus-visible{ outline:2px solid #65baff; outline-offset:-3px; }
        .form-grid .gamertags-section{ grid-column:1 / -1; margin-bottom:14px; border:1px solid #294457; border-radius:8px; }
        .gamertags-section > summary{ padding:12px; color:#e4f0f8; font-weight:bold; font-size:12px; }
        .gamertags-fields{ padding:12px; }
        .editor-box{ height:180px; background:radial-gradient(circle,#173650,#07111b); border:1px solid #396587; }
        .profile-preview{ border-color:#294b64; background:#091725; }
        .form-row label{ color:#e4f0f8; }
        .form-row input,.form-row select,.form-row textarea{ background:#081522; border-color:#36566d; color:#f2f7fb; min-height:42px; }
        .form-row input:focus,.form-row select:focus,.form-row textarea:focus{ border-color:#65baff; }
        .notice{ background:#102c40; border-color:#345d76; color:#c6dbe9; }
        .save-button{ padding:0 18px; }
        .section-intro{ margin:0 0 16px; color:#b5ccdc; line-height:1.6; }
        .visibility-list{ display:grid; gap:0; }
        .visibility-row{ display:flex; justify-content:space-between; align-items:center; gap:16px; padding:14px 0; border-top:1px solid #284457; }
        .visibility-row strong,.visibility-row small{ display:block; }
        .visibility-row strong{ color:#f3f8fc; font-size:13px; }
        .visibility-row small{ margin-top:4px; color:#a2bbcc; line-height:1.45; }
        .visibility-switch{ display:flex; align-items:center; gap:8px; flex:none; color:#d5e8f4; font-weight:bold; }
        .visibility-switch input{ width:18px; height:18px; accent-color:#4fa9df; }
        .special-profile{ border-color:#795f35; background:linear-gradient(135deg,#2c261c,#111e29 58%,#0a1724); }
        .special-profile .box-title{ border-color:#6b5633; color:#f3d996; }
        .special-profile-heading{ display:flex; align-items:center; gap:14px; }
        .special-profile-heading > span{ display:grid; place-items:center; width:46px; height:46px; flex:none; border:1px solid #b18f51; border-radius:12px; color:#f3d478; font-size:24px; background:#3a2f1e; }
        .special-profile-heading strong{ color:#f7e5b4; font-size:15px; }
        .special-profile-heading p{ margin:5px 0 0; color:#c9c6b6; line-height:1.5; }
        .founder-profile-access{ margin-top:20px; padding-top:16px; border-top:1px solid #5b523e; }
        .founder-profile-access > strong{ color:#f1e0b0; }
        .staff-player-picker{ position:relative; margin-top:10px; }
        .staff-player-picker input{ width:100%; min-height:42px; padding:10px 12px; border:1px solid #466478; border-radius:8px; background:#081522; color:#fff; }
        .staff-player-picker ul{ position:absolute; z-index:10; top:100%; left:0; right:0; margin:4px 0 0; padding:4px; list-style:none; background:#102538; border:1px solid #517596; border-radius:8px; }
        .staff-player-picker li{ padding:9px; cursor:pointer; color:#e4f2fb; }
        .staff-player-picker li:hover,.staff-player-picker li[aria-selected="true"]{ background:#24506b; }
        .staff-player-status{ color:#bfd5e3; }
        .founder-access-actions{ display:flex; gap:8px; margin-top:10px; }
        .founder-access-actions .edit-button{ width:auto; margin:0; padding:0 16px; }
        .linked-id-form{ display:grid; grid-template-columns:1fr 1.4fr auto; align-items:end; gap:10px; }
        .linked-id-form label{ color:#e4f0f8; font-weight:bold; font-size:12px; }
        .linked-id-form input{ display:block; width:100%; min-height:42px; margin-top:7px; padding:10px 12px; border:1px solid #36566d; border-radius:8px; background:#081522; color:#fff; }
        .linked-id-cancel,.linked-id-row button{ border:0; background:transparent; color:#92c9ec; font-weight:bold; cursor:pointer; padding:7px; }
        .linked-id-list{ margin-top:16px; }
        .linked-id-row{ display:flex; justify-content:space-between; align-items:center; gap:12px; padding:12px 0; border-top:1px solid #284457; }
        .linked-id-row strong,.linked-id-row small{ display:block; overflow-wrap:anywhere; }
        .linked-id-row small{ margin-top:4px; color:#a9c3db; }
        button:disabled{ opacity:.6; cursor:not-allowed; }
        @media (max-width:860px){
          .edit-grid{ grid-template-columns:1fr; }
          .edit-grid aside{ position:static; }
          .form-grid{ grid-template-columns:1fr; }
          .award-slots{ grid-template-columns:repeat(3,1fr); }
          .friend-slots{ grid-template-columns:repeat(2,1fr); }
          .manage-grid{ grid-template-columns:repeat(2,1fr); }
          .logo-text{ font-size:28px; }
        }
        @media (max-width:600px){
          .page{ padding:12px 10px 40px; }
          .header{ min-height:62px; }
          .logo-text{ font-size:25px; line-height:26px; }
          .logo-sub{ font-size:8px; letter-spacing:3px; }
          .title-bar{ min-height:0; padding:20px; }
          .title-main{ font-size:23px; }
          .nav{ padding:8px; }
          .nav button{ flex:1 1 auto; padding:8px; }
          .box-body{ padding:16px; }
          .editor-box{ height:145px; }
          .linked-id-form{ grid-template-columns:1fr; }
          .linked-id-row{ align-items:flex-start; }
        }
      `}</style>

      <div className="page">
        <div className="wrapper">
          <header className="header">
            <div className="logo-box">
              <Image className="logo-emblem" width={48} height={48} src="/logo-emblem.png" alt="" />

              <div>
                <div className="logo-text">GAMEBATTLES</div>
                <div className="logo-sub">WHERE GAMING FINDS ITS EDGE</div>
              </div>
            </div>
          </header>

          <div className="title-bar">
            <div>
              <Link className="profile-back" href="/profile" onClick={(event) => handleNavClick(event, "/profile")}>← Back to profile</Link>
              <div className="title-main">Account / Profile</div>
              <div className="title-sub">
                Your picture, usernames and profile settings.
              </div>
            </div>
          </div>

          <nav className="nav">
            <button className={activeTab === "main" ? "active" : ""} onClick={() => handleTabChange("main")}>Main Edit</button>
            <button className={activeTab === "awards" ? "active" : ""} onClick={() => handleTabChange("awards")}>Awards</button>
            <button className={activeTab === "friends" ? "active" : ""} onClick={() => handleTabChange("friends")}>Friends</button>
            <button className={activeTab === "settings" ? "active" : ""} onClick={() => handleTabChange("settings")}>Settings</button>
          </nav>

          <div className="edit-grid" style={activeTab === "main" ? undefined : { gridTemplateColumns: "minmax(0,1fr)" }}>
            {activeTab === "main" && (
            <aside>
              <div className="box">
                <div className="box-title">Avatar Editor</div>
                <div className="box-body">
                  <label className="editor-box">
                    <input type="file" accept="image/*" onChange={handleAvatarChange} />
                    {avatarPreview ? <Image unoptimized width={240} height={180} loading="lazy" decoding="async" src={avatarPreview} alt="Avatar Preview" /> : "AVATAR PREVIEW"}
                  </label>

                  <label className="edit-button">
                    <input type="file" accept="image/*" onChange={handleAvatarChange} />
                    Edit Avatar
                  </label>

                  <div className="help-text">
                    Choose an image and save your changes.
                  </div>
                </div>
              </div>
            </aside>
            )}
            <main>
              {activeTab === "main" && (
                <>
                <div className="box">
                  <div className="box-title">Main Profile Settings</div>

                  <div className="box-body form-grid">
                    <div className="form-row">
                      <label>Current Status</label>
                      <select value={currentStatus} onChange={(event) => { setCurrentStatus(event.target.value); markChanged(); }}>
                        <option>Dynamic</option>
                        <option>Private</option>
                      </select>
                      <div className="field-note">
                        Dynamic reflects your activity; Private hides it.
                      </div>
                    </div>

                    <div className="form-row">
                      <label>Profile Glow</label>
                      <select value={profileGlow} onChange={(event) => { setProfileGlow(event.target.value); markChanged(); }}>
                        <option>On</option>
                        <option>Off</option>
                        {isFounder && <option value="RGB">Founder RGB</option>}
                      </select>
                      {isFounder && profileGlow === "RGB" && <div className="founder-rgb-preview">
                        <div><strong>Founder RGB</strong><span>Flowing color surrounds your profile.</span></div>
                      </div>}
                    </div>

                    <div className="form-row">
                      <label>Location</label>
                      <input
                        value={location}
                        onChange={(event) => { setLocation(event.target.value); markChanged(); }}
                        placeholder="Example: Canada"
                        disabled={locationLocked}
                      />
                      {locationLocked && (
                        <div className="field-note">Location locked after first save.</div>
                      )}
                    </div>

                    <div className="form-row">
                      <label htmlFor="identity-display-preference">Display GT or Username</label>
                      <select id="identity-display-preference" value={identityDisplayPreference} onChange={(event) => {
                        if (event.target.value === "gamertag" && !verifiedRosterGamertagAvailable) return;
                        setIdentityDisplayPreference(event.target.value === "gamertag" ? "gamertag" : "username");
                        markChanged();
                      }}>
                        <option value="username">Display Username</option>
                        <option value="gamertag" disabled={!verifiedRosterGamertagAvailable}>Display Gamertag (GT)</option>
                      </select>
                      <div className="field-note">Your choice applies to public team rosters. Matches use your verified gaming account.</div>
                      {!verifiedRosterGamertagAvailable && <div className="field-note">A verified gamertag for a team roster is required to select gamertag display.</div>}
                    </div>

                    <details className="compact-section gamertags-section" open={gamertagsOpen} onToggle={(event) => setGamertagsOpen(event.currentTarget.open)}>
                      <summary>System Gamertags &amp; Steam</summary>
                      <div className="form-row gamertags-fields" ref={gamingAccountSectionRef}>
                      <input value={gtXbox} onChange={(e) => { setGtXbox(e.target.value); markChanged(); }} placeholder="Xbox GT" style={{marginBottom:8}} />
                      <input value={gtPlaystation} onChange={(e) => { setGtPlaystation(e.target.value); markChanged(); }} placeholder="PlayStation ID" style={{marginBottom:8}} />
                      <input value={gtNintendo} onChange={(e) => { setGtNintendo(e.target.value); markChanged(); }} placeholder="Nintendo ID" style={{marginBottom:8}} />
                      <input ref={gamingAccountIdInputRef} value={gtPc} onChange={(e) => { setGtPc(e.target.value); markChanged(); }} placeholder="PC / Steam ID" style={{marginBottom:8}} />
                      <button
                        className="save-button"
                        type="button"
                        onClick={() => void (identities.some((identity) => identity.provider === "steam" && identity.status === "verified") ? unlinkSteam() : linkWithSteam())}
                        disabled={steamLinking}
                      >
                        {steamLinking ? "Updating Steam link..." : identities.some((identity) => identity.provider === "steam" && identity.status === "verified") ? "Unlink Steam" : "Link with Steam"}
                      </button>
                      <div className="field-note">Typed IDs are not verified. A verified linked account is required to join a team.</div>
                      <div className="field-note">Steam linking confirms your Steam account. Counter-Strike 2 uses your verified Steam ID; automatic game invitations are not available.</div>
                      {(["steam", "xbox", "playstation"] as const).map((provider) => {
                        const identity = identities.find((entry) => entry.provider === provider);
                        return <div className="field-note" key={provider}>
                          {provider === "steam" ? "Steam" : provider === "xbox" ? "Xbox" : "PlayStation"}: {identity?.status || "not linked"}
                          {identity?.status === "verified" && identity.verified_account_id ? ` (${identity.verified_account_id})` : ""}
                          {identity?.status === "verified" && identity.verified_at ? ` · ${new Date(identity.verified_at).toLocaleDateString()}` : ""}
                          {identity?.status === "verified" && identity.verification_method ? ` · ${identity.verification_method}` : ""}
                          {!identity && provider !== "steam" ? " — official verification is not available yet." : ""}
                        </div>;
                      })}
                      {identityError && <div className="error-text" role="alert">{identityError}</div>}
                      {steamError && <div className="error-text" role="alert">{steamError}</div>}
                      </div>
                    </details>

                    <div className="save-row">
                      {hasChanges && <div className="warning-message" role="status">You have unsaved changes.</div>}
                      <button className="save-button" type="button" disabled={saving} onClick={handleSave}>
                        {saving ? "Saving..." : "Save Changes"}
                      </button>

                      {savedMessage && (
                        <div className={savedMessage.startsWith("Save failed:") ? "error-text" : "saved-message"} role={savedMessage.startsWith("Save failed:") ? "alert" : "status"}>
                          {savedMessage}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <LinkedIds userId={currentUser.id} />
                <ProfileControls userId={currentUser.id} isOwner={isOwner} />
                </>
              )}

              {activeTab === "awards" && (
                <>
                <div className="box">
                  <div className="box-title">Top 6 Awards (shown on your profile)</div>
                  <div className="box-body">
                    <div className="notice">
                      Drag awards into a slot, reorder them, or remove them. Your changes save automatically. Slot 1 is shown first on your profile.
                    </div>
                    <div className="award-slots">
                      {Array.from({ length: 6 }).map((_, idx) => {
                        const key = displayAwards[idx];
                        const award = earnedAwards.find((a) => awardKey(a) === key);
                        return (
                          <div
                            key={idx}
                            className={`award-slot ${award ? "filled" : ""} ${dragOverSlot === idx ? "over" : ""}`}
                            draggable={!!award}
                            onDragStart={() => award && setDragSource({ from: "slot", key })}
                            onDragEnd={() => { setDragSource(null); setDragOverSlot(null); }}
                            onDragOver={(event) => { event.preventDefault(); setDragOverSlot(idx); }}
                            onDragLeave={() => setDragOverSlot(null)}
                            onDrop={(event) => { event.preventDefault(); handleSlotDrop(idx); }}
                          >
                            <span className="slot-number">{idx + 1}</span>
                            {award ? (
                              <>
                                <div className="slot-art">
                                  <AwardArt name={award.name} group={award.award_group} height={92} />
                                </div>
                                <div className="slot-name">{award.name}</div>
                                <button type="button" className="slot-remove" onClick={() => removeAwardAt(idx)} aria-label={`Remove ${award.name}`}>×</button>
                              </>
                            ) : (
                              <div className="slot-empty">Drop award here</div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="save-row">
                      {awardSaveStatus.message && <div role={awardSaveStatus.state === "error" ? "alert" : "status"} className="saved-message">{awardSaveStatus.message}</div>}
                      {awardsReady && awardSaveStatus.state === "error" && <button className="save-button" type="button" onClick={() => saveAwardSlots(awardsDraft.current)}>Retry saving</button>}
                    </div>
                  </div>
                </div>

                <div
                  className="box"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragSource?.from === "slot") removeAwardAt(awardsDraft.current.indexOf(dragSource.key));
                    setDragSource(null);
                    setDragOverSlot(null);
                  }}
                >
                  <div className="box-title">All My Awards ({earnedAwards.length})</div>
                  <div className="box-body">
                    {earnedAwards.length === 0 ? (
                      <div className="help-text">You have not earned any awards yet.</div>
                    ) : (
                      <div className="award-pool">
                        {earnedAwards.map((award) => {
                          const key = awardKey(award);
                          const used = displayAwards.includes(key);
                          return (
                            <div
                              key={key}
                              className={`pool-award ${used ? "used" : ""}`}
                              draggable
                              onDragStart={() => setDragSource({ from: "pool", key })}
                              onDragEnd={() => { setDragSource(null); setDragOverSlot(null); }}
                              onClick={() => addAwardToFirstSlot(key)}
                              title={`${award.name} — ${award.reason}. Click or drag to add.`}
                            >
                              <div className="slot-art">
                                <AwardArt name={award.name} group={award.award_group} height={72} />
                              </div>
                              <div className="slot-name">{award.name}</div>
                              {used && <div className="pool-badge">On profile</div>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
                </>
              )}

              {activeTab === "friends" && (
                <>
                <div className="box">
                  <div className="box-title">Top 4 Friends</div>
                  <div className="box-body">
                    <div className="notice">
                      Drag friends from the list below into a slot, drag between slots to reorder, or drag a slot back to the list to remove it. Slot 1 is shown first on your profile.
                    </div>
                    <div className="friend-slots">
                      {Array.from({ length: 4 }).map((_, idx) => {
                        const key = displayFriends[idx];
                        const friend = friends.find((f) => f.id === key);
                        return (
                          <div
                            key={idx}
                            className={`award-slot ${friend ? "filled" : ""} ${friendOver === idx ? "over" : ""}`}
                            draggable={!!friend}
                            onDragStart={() => friend && setFriendDrag({ from: "slot", key })}
                            onDragEnd={() => { setFriendDrag(null); setFriendOver(null); }}
                            onDragOver={(event) => { event.preventDefault(); setFriendOver(idx); }}
                            onDragLeave={() => setFriendOver(null)}
                            onDrop={(event) => { event.preventDefault(); dropFriend(idx); }}
                          >
                            <span className="slot-number">{idx + 1}</span>
                            {friend ? (
                              <>
                                <div className="friend-avatar">
                                  {friend.avatar_url ? <Image unoptimized width={80} height={80} loading="lazy" decoding="async" src={friend.avatar_url} alt={friend.username} /> : friend.username.slice(0, 2).toUpperCase()}
                                </div>
                                <div className="slot-name">{friend.username}</div>
                                <button type="button" className="slot-remove" onClick={() => changeFriends(displayFriends.filter((_, i) => i !== idx))} aria-label={`Remove ${friend.username}`}>×</button>
                              </>
                            ) : (
                              <div className="slot-empty">Drop friend here</div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="save-row">
                      <button className="save-button" type="button" disabled={savingFriends || !friendsReady} onClick={saveFriends}>
                        {savingFriends ? "Saving..." : "Save Friends"}
                      </button>
                      {friendsMessage && (
                        <div className={friendsMessage.startsWith("Could not") ? "warning-message" : "saved-message"}>{friendsMessage}</div>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  className="box"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (friendDrag?.from === "slot") changeFriends(displayFriends.filter((id) => id !== friendDrag.key));
                    setFriendDrag(null);
                    setFriendOver(null);
                  }}
                >
                  <div className="box-title">All My Friends ({friendsCount})</div>
                  <div className="box-body">
                    {friends.length === 0 ? (
                      <div className="help-text">You have no friends yet.</div>
                    ) : (
                      <div className="award-pool">
                        {friends.map((friend) => {
                          const used = displayFriends.includes(friend.id);
                          return (
                            <div
                              key={friend.id}
                              className={`pool-award ${used ? "used" : ""}`}
                              draggable
                              onDragStart={() => setFriendDrag({ from: "pool", key: friend.id })}
                              onDragEnd={() => { setFriendDrag(null); setFriendOver(null); }}
                              onClick={() => {
                                if (!used && displayFriends.length < 4) changeFriends([...displayFriends, friend.id]);
                              }}
                              title={`${friend.username}. Click or drag to add.`}
                            >
                              <div className="friend-avatar">
                                {friend.avatar_url ? <Image unoptimized width={80} height={80} loading="lazy" decoding="async" src={friend.avatar_url} alt={friend.username} /> : friend.username.slice(0, 2).toUpperCase()}
                              </div>
                              <div className="slot-name">{friend.username}</div>
                              {used && <div className="pool-badge">On profile</div>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
                </>
              )}

              {activeTab === "settings" && (
                <>
                <div className="box">
                  <div className="box-title">Email</div>
                  <div className="box-body">
                    <div className="form-row">
                      <label>Primary Email</label>
                      <input value={currentUser?.email || ""} readOnly />
                      <div className="field-note">Your primary email is linked to this account and cannot be changed.</div>
                    </div>
                    <div className="form-row">
                      <label>Second Email</label>
                      {secondaryEmail ? (
                        <>
                          <input value={secondaryEmail} readOnly />
                          <div className="field-note">Linked. Accounts can have at most 2 emails, and linked emails cannot be changed or removed.</div>
                        </>
                      ) : (
                        <>
                          <input type="email" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} placeholder="Add one more email address" />
                          <div className="field-note">You can link one extra email. Once linked it cannot be changed or removed.</div>
                        </>
                      )}
                    </div>
                    {!secondaryEmail && (
                      <div className="save-row">
                        <button className="save-button" type="button" disabled={settingsBusy || !privateProfileReady} onClick={linkSecondEmail}>Link Email</button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="box">
                  <div className="box-title">Privacy</div>
                  <div className="box-body">
                    <div className="form-row">
                      <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <input type="checkbox" style={{ width: "auto" }} checked={statsPublic} onChange={(event) => toggleStatsPublic(event.target.checked)} />
                        Let other players view my stats
                      </label>
                      <div className="field-note">When off, the View Player Stats link is hidden on your profile and your stats page is private.</div>
                    </div>
                    <div className="form-row">
                      <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <input type="checkbox" style={{ width: "auto" }} checked={friendsPublic} disabled={!friendsPrivacyReady || savingFriendsPrivacy} onChange={(event) => void toggleFriendsPublic(event.target.checked)} />
                        Let other players view my friends
                      </label>
                      <div className="field-note">When off, your friends list and Top Friends are private. You can still see your own friends and requests.</div>
                    </div>
                                          <div className="form-row">
                                            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                              <input type="checkbox" style={{ width: "auto" }} checked={emailNotifications} onChange={(event) => toggleEmailNotifications(event.target.checked)} />
                                              Email me match and team notifications
                                            </label>
                                          </div>
                  </div>
                </div>

                <div className="box">
                  <div className="box-title">Account Security</div>
                  <div className="box-body">
                    <Link href="/profile/security">Two-factor, sessions, export or delete your account</Link>
                  </div>
                </div>

                <div className="box">
                  <div className="box-title">Password</div>
                  <div className="box-body">
                    <div className="form-row">
                      <label>New Password</label>
                      <input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder="At least 8 characters" />
                    </div>
                    <div className="form-row">
                      <label>Confirm New Password</label>
                      <input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Re-enter new password" />
                    </div>
                    <div className="save-row">
                      <button className="save-button" type="button" disabled={settingsBusy} onClick={changePassword}>Update Password</button>
                    </div>
                  </div>
                </div>

                {settingsMessage && (
                  <div className={settingsMessage.ok ? "saved-message" : "error-text"}>{settingsMessage.text}</div>
                )}
                </>
              )}
            </main>
          </div>

          <footer className="footer">© 2026 Competitive Gaming Network</footer>
        </div>
      </div>
    </>
  );
}

export default function EditProfilePage() {
  return (
    <Suspense fallback={<div style={{ color: "white", padding: 40 }}>Loading profile editor...</div>}>
      <EditProfileContent />
    </Suspense>
  );
}
