import Link from "next/link";
import PlayerSearchInput from "../components/PlayerSearchInput";
import { gamingGames, gamingPlatforms } from "../../lib/gamingAccounts";
import { rankFromXp } from "../../lib/playerRank";

type ProfileResult = {
  id: string;
  username: string | null;
  country?: string | null;
  location?: string | null;
  avatar_url?: string | null;
  created_at?: string | null;
  wins?: number | null;
  losses?: number | null;
  xp?: number | null;
  recently_active?: boolean;
  has_team?: boolean;
};

type MembersPageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

const rankOptions = [
  ["rookie", "Rookie"],
  ["contender", "Contender"],
  ["challenger", "Challenger"],
  ["striker", "Striker"],
  ["veteran", "Veteran"],
  ["ace", "Ace"],
  ["commander", "Commander"],
  ["phantom", "Phantom"],
  ["titan", "Titan"],
  ["legend", "Legend"],
] as const;

function MemberCard({
  player,
  activity = false,
}: {
  player: ProfileResult;
  activity?: boolean;
}) {
  const username = player.username || "Unnamed Player";

  return (
    <Link className="member-card" href={`/profile?userId=${encodeURIComponent(player.id)}`}>
      <span className="member-avatar">
        {player.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={player.avatar_url} alt="" loading="lazy" decoding="async" />
        ) : (
          username.slice(0, 2).toUpperCase()
        )}
      </span>
      <span className="member-card-content">
        <span className="member-card-top">
          <strong>{username}</strong>
          {activity && player.recently_active && <span className="member-new">ACTIVE</span>}
          {!activity && player.has_team && <span className="member-new">TEAM</span>}
        </span>
        <span className="member-card-meta">
          {[player.location, player.country].filter(Boolean).join(", ") || "GameBattles member"}
        </span>
        {player.xp !== null && player.xp !== undefined && (
          <span className="member-joined">
            {rankFromXp(player.xp).title} · {player.wins || 0}-{player.losses || 0}
          </span>
        )}
        {player.xp == null && player.created_at && (
          <span className="member-joined">
            Joined {new Date(player.created_at).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
              timeZone: "UTC",
            })}
          </span>
        )}
      </span>
      <span className="member-card-arrow" aria-hidden="true">→</span>
    </Link>
  );
}

export default async function MembersPage({ searchParams }: MembersPageProps) {
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q.trim().slice(0, 80) : "";
  const game = typeof params.game === "string" && gamingGames.some((item) => item.value === params.game)
    ? params.game
    : "any";
  const platform = typeof params.platform === "string" && gamingPlatforms.some((item) => item.value === params.platform)
    ? params.platform
    : "any";
  const team = typeof params.team === "string" && ["any", "with", "without"].includes(params.team)
    ? params.team
    : "any";
  const rank = typeof params.rank === "string" && rankOptions.some(([value]) => value === params.rank)
    ? params.rank
    : "any";
  const active = typeof params.active === "string" && ["any", "7", "30", "90"].includes(params.active)
    ? params.active
    : "any";
  const sort = typeof params.sort === "string" && ["active", "newest", "rank", "username"].includes(params.sort)
    ? params.sort
    : "active";
  const parsedPage = typeof params.page === "string" ? Number.parseInt(params.page, 10) : 1;
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? Math.min(parsedPage, 2147483647) : 1;

  const { supabase } = await import("../../lib/supabase");
  const { data, error } = await supabase.rpc("gb_member_directory", {
    p_search: search || null,
    p_game: game === "any" ? null : game,
    p_platform: platform === "any" ? null : platform,
    p_team: team,
    p_rank: rank === "any" ? null : rank,
    p_active: active,
    p_sort: sort,
    p_page: page,
    p_page_size: 12,
  });
  const directory = data as {
    players?: ProfileResult[];
    total?: number;
    page?: number;
    pageSize?: number;
    totalPages?: number;
  } | null;
  const results = (directory?.players || []) as ProfileResult[];
  const total = directory?.total || 0;
  const totalPages = directory?.totalPages || 1;
  const currentPage = directory?.page || page;
  const directoryError = error?.message || "";

  const buildPageHref = (targetPage: number) => {
    const query = new URLSearchParams();
    if (search) query.set("q", search);
    if (game !== "any") query.set("game", game);
    if (platform !== "any") query.set("platform", platform);
    if (team !== "any") query.set("team", team);
    if (rank !== "any") query.set("rank", rank);
    if (active !== "any") query.set("active", active);
    if (sort !== "active") query.set("sort", sort);
    if (targetPage > 1) query.set("page", String(targetPage));
    const suffix = query.toString();
    return `/members${suffix ? `?${suffix}` : ""}`;
  };

  return (
    <main className="members-page">
      <style>{`
        .members-page{min-height:100vh;padding:28px 16px 64px;background:radial-gradient(ellipse at 50% -10%,#16344c 0,#091521 45%,#05090e 100%);color:#e6edf4;font-family:Tahoma,Verdana,Arial,sans-serif}
        .members-wrap{width:min(100%,960px);margin:0 auto}
        .members-topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px}
        .members-brand{display:flex;align-items:center;gap:10px;color:#f5f8fb;text-decoration:none}
        .members-brand-mark{display:grid;width:36px;height:36px;place-items:center;border:1px solid #456b88;border-radius:8px;background:linear-gradient(145deg,#173b56,#0a1a28);color:#f2c14e;font-size:15px;font-weight:900}
        .members-brand-name{font-size:14px;font-weight:900;letter-spacing:.07em}
        .members-brand-tagline{display:block;margin-top:3px;color:#8da7ba;font-size:9px;font-weight:normal;letter-spacing:.1em;text-transform:uppercase}
        .members-nav{display:flex;gap:7px}
        .members-nav a{padding:8px 11px;border:1px solid #29465e;border-radius:6px;background:#0a1722;color:#bfd0de;font-size:11px;font-weight:700;text-decoration:none}
        .members-nav a:hover{border-color:#5a82a0;color:#fff}
        .members-panel{overflow:hidden;border:1px solid #2a4962;border-radius:10px;background:linear-gradient(155deg,rgba(13,31,46,.98),rgba(7,15,23,.99));box-shadow:0 20px 55px rgba(0,0,0,.32)}
        .members-hero{padding:26px 28px 22px;border-bottom:1px solid #20384b}
        .members-kicker{display:flex;align-items:center;gap:8px;color:#f2c14e;font-size:10px;font-weight:900;letter-spacing:.16em;text-transform:uppercase}
        .members-kicker:before{width:18px;height:2px;background:#f2c14e;content:""}
        .members-hero h1{margin:10px 0 7px;color:#f7fafc;font-size:clamp(25px,4vw,34px);letter-spacing:-.03em;line-height:1.15}
        .members-hero p{margin:0;color:#a8bdcd;font-size:13px;line-height:1.6}
        .search-box{display:flex;gap:9px;margin-top:20px;padding:8px;border:1px solid #355a75;border-radius:8px;background:#050d14;box-shadow:inset 0 1px 5px rgba(0,0,0,.35)}
        .search-box>div{flex:1;min-width:0}
        .search-box input{display:block;width:100%;height:42px;margin:0;padding:0 12px;border:0;outline:0;background:transparent;color:#f4f8fc;font:13px Tahoma,Verdana,Arial,sans-serif}
        .search-box input::placeholder{color:#71889b}
        .search-box:focus-within{border-color:#76a9cd;box-shadow:0 0 0 3px rgba(83,151,199,.13)}
        .search-box button{min-height:42px;padding:0 17px;border:1px solid #e8c35e;border-radius:6px;background:linear-gradient(180deg,#e6c45f,#b58723);color:#101820;font:900 11px Tahoma,Verdana,Arial,sans-serif;cursor:pointer}
        .search-box button:hover{filter:brightness(1.08)}
        .members-section{padding:21px 28px 26px}
        .section-heading{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:12px}
        .section-heading h2{margin:0;color:#edf4f9;font-size:15px;letter-spacing:.01em}
        .section-heading span{color:#8299ab;font-size:10px}
        .member-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
        .member-card{display:flex;min-width:0;align-items:center;gap:12px;padding:12px;border:1px solid #20384b;border-radius:7px;background:linear-gradient(120deg,#0d1d2b,#09131d);color:inherit;text-decoration:none;transition:border-color .15s,background .15s,transform .15s}
        .member-card:hover{transform:translateY(-1px);border-color:#47718f;background:linear-gradient(120deg,#12283a,#0c1925)}
        .member-card:focus-visible{outline:2px solid #f2c14e;outline-offset:2px}
        .member-avatar{display:grid;width:42px;height:42px;flex:none;place-items:center;overflow:hidden;border:1px solid #34546e;border-radius:7px;background:linear-gradient(145deg,#1b3d56,#102031);color:#d7e8f4;font-size:12px;font-weight:900}
        .member-avatar img{width:100%;height:100%;object-fit:cover}
        .member-avatar img[src*="mascot-founder-hd"]{object-fit:contain;background:#030b18}
        .member-card-content{display:grid;min-width:0;gap:4px}
        .member-card-top{display:flex;align-items:center;gap:8px;min-width:0}
        .member-card-top strong{overflow:hidden;color:#f2c14e;font-size:12px;text-overflow:ellipsis;text-transform:uppercase;white-space:nowrap}
        .member-new{padding:2px 5px;border:1px solid #3e765e;border-radius:3px;background:#102b22;color:#8be0b2;font-size:8px;font-weight:900;letter-spacing:.08em}
        .member-card-meta,.member-joined{overflow:hidden;color:#9eb3c3;font-size:10px;line-height:1.4;text-overflow:ellipsis;white-space:nowrap}
        .member-joined{color:#748da0;font-size:9px}
        .member-card-arrow{margin-left:auto;color:#6e899e;font-size:17px}
        .members-note,.members-error,.members-empty{padding:13px 15px;border:1px solid #263f53;border-radius:6px;background:#091621;color:#a8bdcd;font-size:12px;line-height:1.55}
        .members-error{border-color:#713b43;background:#211116;color:#ffb7bd}
        .members-empty{border-style:dashed;color:#a8bdcd}
        .search-context{margin:0 0 13px;color:#9eb3c3;font-size:12px}
        .search-context strong{color:#f2c14e}
        .directory-filters{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px;margin-top:10px}
        .directory-filters label{display:grid;gap:5px;color:#91aabd;font-size:9px;font-weight:900;letter-spacing:.08em;text-transform:uppercase}
        .directory-filters select{width:100%;height:38px;padding:0 8px;border:1px solid #29465e;border-radius:6px;background:#091620;color:#dceaf4;font:11px Tahoma,Verdana,Arial,sans-serif}
        .directory-filters button{align-self:end;height:38px;border:1px solid #e8c35e;border-radius:6px;background:linear-gradient(180deg,#e6c45f,#b58723);color:#101820;font:900 11px Tahoma,Verdana,Arial,sans-serif;cursor:pointer}
        .directory-filters select:focus-visible,.directory-pagination a:focus-visible{outline:2px solid #f2c14e;outline-offset:2px}
        .directory-pagination{display:flex;justify-content:center;align-items:center;gap:8px;margin-top:16px;color:#91aabd;font-size:11px}
        .directory-pagination a{min-width:36px;padding:8px 10px;border:1px solid #29465e;border-radius:6px;background:#091620;color:#dceaf4;text-align:center;text-decoration:none}
        .directory-pagination a:hover{border-color:#6da7ca;color:#fff}
        .directory-pagination .disabled{padding:8px 10px;border:1px solid #1d3040;border-radius:6px;color:#5f7484}
        @media(max-width:620px){.members-page{padding:18px 10px 40px}.members-hero{padding:21px 17px 18px}.members-section{padding:18px 17px 22px}.members-nav{gap:5px}.members-nav a{padding:7px 8px;font-size:10px}.members-brand-name{font-size:12px}.search-box{gap:6px}.search-box button{padding:0 10px;font-size:10px}.directory-filters{grid-template-columns:repeat(2,minmax(0,1fr))}.member-grid{grid-template-columns:1fr}}
        @media(max-width:370px){.members-brand-tagline{font-size:8px}.members-nav a{padding:7px 6px}.search-box button{padding:0 8px}}
      `}</style>

      <div className="members-wrap">
        <div className="members-topbar">
          <Link className="members-brand" href="/home">
            <span>
              <span className="members-brand-name">GameBattles</span>
              <span className="members-brand-tagline">Where gaming finds its edge</span>
            </span>
          </Link>
          <nav className="members-nav" aria-label="Member navigation">
            <Link href="/profile">My Profile</Link>
          </nav>
        </div>

        <section className="members-panel">
          <header className="members-hero">
            <div className="members-kicker">Community directory</div>
            <h1>Find your next teammate.</h1>
            <p>Search members and discover players by game, platform, team status or competitive rank. Game and platform filters use publicly displayed gaming identities.</p>
            <form className="search-box" action="/members" method="get">
              <PlayerSearchInput name="q" placeholder="Username" defaultValue={search} />
              <button type="submit">Search Members</button>
            </form>
            <form className="directory-filters" action="/members" method="get">
              <input type="hidden" name="q" value={search} />
              <label>
                Game
                <select name="game" defaultValue={game}>
                  <option value="any">All games</option>
                  {gamingGames.map((item) => (
                    <option value={item.value} key={`${item.category}-${item.value}`}>{item.label}</option>
                  ))}
                </select>
              </label>
              <label>
                Platform
                <select name="platform" defaultValue={platform}>
                  <option value="any">All platforms</option>
                  {gamingPlatforms.map((item) => (
                    <option value={item.value} key={item.value}>{item.value === "pc" ? "PC" : item.label.replace(" Gamertag", "").replace(" Online ID", "")}</option>
                  ))}
                </select>
              </label>
              <label>
                Team
                <select name="team" defaultValue={team}>
                  <option value="any">Any status</option>
                  <option value="with">With a team</option>
                  <option value="without">Without a team</option>
                </select>
              </label>
              <label>
                Rank
                <select name="rank" defaultValue={rank}>
                  <option value="any">All ranks</option>
                  {rankOptions.map(([value, label]) => (
                    <option value={value} key={value}>{label}</option>
                  ))}
                </select>
              </label>
              <label>
                Recent activity
                <select name="active" defaultValue={active}>
                  <option value="any">Any time</option>
                  <option value="7">Past 7 days</option>
                  <option value="30">Past 30 days</option>
                  <option value="90">Past 90 days</option>
                </select>
              </label>
              <label>
                Sort
                <select name="sort" defaultValue={sort}>
                  <option value="active">Recently active</option>
                  <option value="newest">Newest members</option>
                  <option value="rank">Highest rank</option>
                  <option value="username">Username A-Z</option>
                </select>
              </label>
              <button type="submit">Apply</button>
            </form>
          </header>

          <section className="members-section" aria-labelledby="members-results-heading">
            {directoryError && <div className="members-error" role="alert">Members could not be loaded: {directoryError}</div>}
            {!directoryError && (
              <>
                <div className="section-heading">
                  <h2 id="members-results-heading">
                    {search ? "Search results" : sort === "active" ? "Recently active players" : "Member directory"}
                  </h2>
                  <span>{total} {total === 1 ? "player" : "players"} · Page {currentPage} of {totalPages}</span>
                </div>
                {search && <p className="search-context">Matches for <strong>{search}</strong></p>}
                {results.length === 0 ? (
                  <div className="members-empty">No members match these filters. Try a broader search or remove a filter.</div>
                ) : (
                  <div className="member-grid">
                    {results.map((player) => (
                      <MemberCard
                        key={player.id}
                        player={player}
                        activity={sort === "active" || active !== "any"}
                      />
                    ))}
                  </div>
                )}
                {totalPages > 1 && (
                  <nav className="directory-pagination" aria-label="Member directory pagination">
                    {currentPage > 1 ? (
                      <Link href={buildPageHref(currentPage - 1)}>← Prev</Link>
                    ) : (
                      <span className="disabled">← Prev</span>
                    )}
                    <span>Page {currentPage} of {totalPages}</span>
                    {currentPage < totalPages ? (
                      <Link href={buildPageHref(currentPage + 1)}>Next →</Link>
                    ) : (
                      <span className="disabled">Next →</span>
                    )}
                  </nav>
                )}
              </>
            )}
          </section>
        </section>
      </div>
    </main>
  );
}
