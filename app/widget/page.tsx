import { GameBattlesPlayerWidget } from "@/app/components/GameBattlesPlayerWidget";
import { buildEmbedSnippet, buildGenericEmbedSnippet, parseLadderWidgetParams } from "@/lib/widget";
import "./widget.css";

const BASE_URL = "https://gamebattles.app";
const demoParams = parseLadderWidgetParams({ category: "call-of-duty", game: "black-ops-6", ladder: "team" });
const snippet = buildEmbedSnippet(BASE_URL, demoParams);
const resultsSnippet = buildGenericEmbedSnippet(`${BASE_URL}/widget/results`, 460, "GameBattles recent results");
const teamSnippet = buildGenericEmbedSnippet(`${BASE_URL}/widget/team?team=YOUR-TEAM-ID`, 340, "GameBattles team standings");

export default function WidgetGalleryPage() {
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "24px 16px" }}>
      <h1>GameBattles Community Widgets</h1>
      <p>
        Free embeddable widgets for streamers, clans and gaming websites. Widgets show live public
        ladder data from GameBattles and link back to the full ladders. No account needed to embed.
      </p>

      <h2>Ladder rankings widget</h2>
      <p>Live preview (example ladder):</p>
      <iframe
        src="/widget/ladder?category=call-of-duty&game=black-ops-6&ladder=team"
        width="100%"
        height={540}
        style={{ border: 0, borderRadius: 12 }}
        loading="lazy"
        title="GameBattles ladder rankings widget preview"
      />
      <p>Embed snippet (change category/game/ladder to your ladder):</p>
      <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", background: "#101418", color: "#e8edf2", padding: 12, borderRadius: 8 }}>
        {snippet}
      </pre>

      <h2>Recent results widget</h2>
      <p>Latest completed matches across GameBattles:</p>
      <iframe
        src="/widget/results"
        width="100%"
        height={460}
        style={{ border: 0, borderRadius: 12 }}
        loading="lazy"
        title="GameBattles recent results widget preview"
      />
      <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", background: "#101418", color: "#e8edf2", padding: 12, borderRadius: 8 }}>
        {resultsSnippet}
      </pre>

      <h2>Team standings widget</h2>
      <p>Show one team&apos;s record and ladder rank. Replace YOUR-TEAM-ID with the team ID from its GameBattles team page URL:</p>
      <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", background: "#101418", color: "#e8edf2", padding: 12, borderRadius: 8 }}>
        {teamSnippet}
      </pre>

      <h2>Player profile widget — preview</h2>
      <p>Template preview with sample data (live player data widgets are on the roadmap — see docs/community-widgets.md):</p>
      <GameBattlesPlayerWidget
        username="SamplePlayer"
        profileUrl="https://gamebattles.app/members"
        ladderRank={12}
        wins={24}
        losses={9}
        winRate="72.7%"
        recentResults={["W", "W", "L", "W", "W"]}
        ghostByteSrc="/mascot-gamebattles-hd.webp"
      />
    </main>
  );
}
