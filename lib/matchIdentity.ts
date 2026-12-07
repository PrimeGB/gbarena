export type MatchRosterIdentity = {
  user_id: string;
  username: string | null;
  account_id: string | null;
};

export function matchRosterPlayers(rows: MatchRosterIdentity[]) {
  return rows.map((row) => {
    const accountId = typeof row.account_id === "string" ? row.account_id.trim() : "";
    return {
      id: row.user_id,
      username: row.username || "Player",
      hasGamingId: !!accountId,
      accountId: accountId || null,
    };
  });
}

export function matchAccountDisplay(accountId: string | null | undefined) {
  return accountId?.trim() ? accountId : "Gaming ID unavailable";
}

type MatchAccountSnapshot = { user_id: string; account_id_at_match: string | null };

export async function loadMatchAccountSnapshots(
  fetchIdentities: () => PromiseLike<{ data: unknown; error: unknown }>,
) {
  try {
    const { data, error } = await fetchIdentities();
    if (!error) return { identities: (data || []) as MatchAccountSnapshot[], message: "" };
  } catch {
    // Identity access must not prevent public match history from loading.
  }
  return { identities: [] as MatchAccountSnapshot[], message: "Stored gaming IDs are unavailable for this viewer." };
}

export function attachMatchAccounts<T extends { user_id?: string | null }>(
  participants: T[],
  identities: MatchAccountSnapshot[],
) {
  const accounts = new Map(identities.map((identity) => [identity.user_id, identity.account_id_at_match]));
  return participants.map((participant) => ({
    ...participant,
    account_id_at_match: participant.user_id ? accounts.get(participant.user_id) ?? null : null,
  }));
}
