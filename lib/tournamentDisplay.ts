export function tournamentRegistrationOpen(
  tournament: { status: string; registration_open: boolean; starts_at: string | null },
  now: number | null,
) {
  return now !== null && tournament.status === "upcoming" && tournament.registration_open &&
    !!tournament.starts_at && new Date(tournament.starts_at).getTime() > now;
}

export function tournamentSystemLabel(platform: string | null | undefined) {
  const normalized = String(platform || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!normalized || ["any", "anyplatform", "all", "allplatforms", "crossplay"].includes(normalized)) {
    return "Crossplay";
  }

  const systems: Record<string, string> = {
    xbox: "Xbox",
    playstation: "PlayStation",
    nintendo: "Nintendo Switch",
    nintendoswitch: "Nintendo Switch",
    pc: "PC",
    mobile: "Mobile",
  };
  return `System only · ${systems[normalized] || platform?.trim() || "Unknown"}`;
}
