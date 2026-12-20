import type { Metadata } from "next";
import {
  ladderCategoryLabel,
  ladderGameLabel,
  ladderPlatformLabel,
  ladderTitleForGame,
  laddersForGame,
} from "./ladderCatalog";

const BASE = "https://gamebattles.app";

export function ladderRouteIsSupported(platform: string, category: string, game: string, ladder?: string) {
  if (!ladderPlatformLabel(platform) || !ladderCategoryLabel(category) || !ladderGameLabel(category, game)) {
    return false;
  }
  return !ladder || laddersForGame(category, game).some((item) => item.slug === ladder);
}

export function formatLadderDescription(platform: string, category: string, game: string, ladder?: string) {
  const platformName = ladderPlatformLabel(platform) || platform;
  const gameName = ladderGameLabel(category, game) || game;
  if (category === "battlefield" && game === "battlefield-6") {
    if (ladder === "singles") {
      return `Play Battlefield 6 1v1 Team Deathmatch on ${platformName}. Review the 10-minute rules, create or join a team, and challenge your next opponent.`;
    }
    if (ladder === "rapid-royal-duos") {
      return `Compete in Battlefield 6 Rapid Royal on ${platformName}. This ladder supports 2v2 and 3v3 team play with shared rankings.`;
    }
    if (ladder === "redsec") {
      return `Join the Battlefield 6 RedSec kill-race ladder on ${platformName}. Play 2v2, 3v3 or 4v4 and review the format requirements before matchmaking.`;
    }
    if (ladder === "team") {
      return `Build a Battlefield 6 team on ${platformName} and compete across supported team formats with rules and standings in one shared ladder.`;
    }
  }
  const ladderName = ladder ? ladderTitleForGame(category, game, ladder) : null;
  return ladderName
    ? `View ${gameName} ${ladderName} rankings and rules on ${platformName}. Find or create a team and start ladder competition.`
    : `Browse ${gameName} ladders for ${platformName}, compare competition formats and find or create a team.`;
}

export function ladderMetadata(
  platform: string,
  category: string,
  game: string,
  ladder?: string,
): Metadata {
  const platformName = ladderPlatformLabel(platform) || platform;
  const gameName = ladderGameLabel(category, game) || game;
  const ladderName = ladder ? ladderTitleForGame(category, game, ladder) : null;
  const title = ladderName
    ? `${gameName} ${ladderName} Ladder on ${platformName}`
    : `${platformName} ${gameName} Ladders`;
  const path = `/ladders/${platform}/${category}/${game}${ladder ? `/${ladder}` : ""}`;

  return {
    title,
    description: formatLadderDescription(platform, category, game, ladder),
    alternates: { canonical: `${BASE}${path}` },
    openGraph: {
      title: `${title} | GameBattles`,
      description: formatLadderDescription(platform, category, game, ladder),
      url: `${BASE}${path}`,
      siteName: "GameBattles",
      type: "website",
    },
  };
}
