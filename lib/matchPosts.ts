import { supabase } from "./supabase";

export async function cancelOpenMatchPost(postId: string): Promise<boolean> {
  const { count, error } = await supabase
    .from("match_posts")
    .update({ status: "cancelled" }, { count: "exact" })
    .eq("id", postId)
    .eq("status", "open");

  if (error) throw new Error(error.message);
  if (count === null || count > 1) throw new Error("Could not confirm whether the match post was cancelled.");
  return count === 1;
}
