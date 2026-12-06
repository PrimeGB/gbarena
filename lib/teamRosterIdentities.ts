import { supabase } from "./supabase";

export type RosterIdentity = {
  user_id: string;
  display_name: string;
  has_verified_identity: boolean;
};

type TeamRosterIdentity = RosterIdentity & { team_id: string };

export async function loadTeamRosterIdentities(teamIds: string[]) {
  const uniqueTeamIds = [...new Set(teamIds)];
  const rosters: Record<string, RosterIdentity[]> = Object.fromEntries(
    uniqueTeamIds.map((teamId) => [teamId, []]),
  );

  for (let offset = 0; offset < uniqueTeamIds.length; offset += 100) {
    const batch = uniqueTeamIds.slice(offset, offset + 100);
    const batchIds = new Set(batch);
    const seen = new Set<string>();
    let rowOffset = 0;
    let total: number | null = null;
    do {
      const { data, error, count } = await supabase.rpc(
        "gb_team_rosters_identities",
        { p_team_ids: batch },
        { count: "exact" },
      ).order("team_id").order("user_id").range(rowOffset, rowOffset + 999);
      if (error) throw new Error(error.message);
      if (!Array.isArray(data) || count === null || !Number.isInteger(count) ||
          count < 0 || (total !== null && count !== total) ||
          rowOffset + data.length > count || (data.length === 0 && rowOffset < count)) {
        throw new Error("Incomplete team roster identities response.");
      }
      total = count;

      for (const { team_id, user_id, display_name, has_verified_identity } of data as TeamRosterIdentity[]) {
        if (!batchIds.has(team_id)) {
          throw new Error("Unexpected team in roster identities response.");
        }
        const key = `${team_id}:${user_id}`;
        if (seen.has(key)) throw new Error("Duplicate team roster identity in response.");
        seen.add(key);
        rosters[team_id].push({ user_id, display_name, has_verified_identity });
      }
      rowOffset += data.length;
    } while (rowOffset < total);
  }
  return rosters;
}
