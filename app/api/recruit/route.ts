import { supabase } from "../../../lib/supabase";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 100;
const MAX_PAGES = 10;

type RecruitPost = {
  id: string;
  user_id: string;
  author: string | null;
  kind: "lft" | "lfp";
  team_id: string | null;
  game: string | null;
  platform: string | null;
  ladder: string | null;
  message: string;
  created_at: string;
};

export async function GET() {
  const posts: RecruitPost[] = [];

  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await supabase
      .from("recruit_posts")
      .select("id,user_id,author,kind,team_id,game,platform,ladder,message,created_at")
      .eq("hidden", false)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error || !data) {
      console.error("Could not load recruitment posts:", error?.message || "No data returned.");
      return Response.json({ error: "Recruitment posts could not be loaded." }, { status: 503 });
    }

    const batch = data as RecruitPost[];
    if (!batch.length) return Response.json({ posts });

    const userIds = [...new Set(batch.map((post) => post.user_id))];
    const { data: profiles, error: profileError } = await supabase
      .from("profiles")
      .select("id")
      .in("id", userIds)
      .eq("is_qa_account", false);
    if (profileError || !profiles) {
      console.error("Could not check recruitment post authors:", profileError?.message || "No data returned.");
      return Response.json({ error: "Recruitment posts could not be loaded." }, { status: 503 });
    }

    const publicUsers = new Set(profiles.map((profile) => profile.id));
    posts.push(...batch.filter((post) =>
      publicUsers.has(post.user_id) && !(post.author || "").toLowerCase().startsWith("qa."),
    ));
    if (posts.length >= PAGE_SIZE) return Response.json({ posts: posts.slice(0, PAGE_SIZE) });
    if (batch.length < PAGE_SIZE) return Response.json({ posts });
  }

  console.error("Recruitment post scan exceeded its limit.");
  return Response.json({ error: "Recruitment posts could not be loaded." }, { status: 503 });
}
