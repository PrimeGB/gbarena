import type { MetadataRoute } from "next";
import {
  gamesForCategory,
  laddersForGame,
  ladderPlatforms,
  isCategoryOnPlatform,
} from "../lib/ladderCatalog";

const BASE = "https://gamebattles.app";

const PAGES = [
  "/home",
  "/about",
  "/getting-started",
  "/general-info",
  "/rules",
  "/latest-news",
  "/forums",
  "/recruit",
  "/champions",
  "/seasons",
  "/activity",
  "/tournaments",
  "/matches/finder",
  "/players/top",
  "/teams/top",
  "/members",
  "/awards",
  "/ambassadors",
  "/ranks",
  "/history",
  "/support",
  "/join",
  "/terms",
  "/privacy",
  "/disclaimer",
  "/credits-terms",
  "/ladders/xbox",
  "/ladders/playstation",
  "/ladders/pc",
  "/ladders/nintendo",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const entries: MetadataRoute.Sitemap = PAGES.map((path) => ({
    url: `${BASE}${path}`,
    lastModified: new Date(),
    changeFrequency: path.startsWith("/ladders") || path.includes("/top") ? "daily" : "weekly",
    priority: path === "/home" ? 1 : 0.7,
  }));

  for (const platform of ladderPlatforms) {
    const categories = [
      "call-of-duty", "battlefield", "apex", "fortnite", "rocket-league",
      "rainbow-six", "old-school", "clash-of-clans", "clash-royale",
      "cod-mobile", "uno", "fighting-games", "sports-games",
      "tactical-shooters", "hero-shooters", "strategy-games",
    ];
    for (const category of categories) {
      if (!isCategoryOnPlatform(platform.value, category)) continue;
      entries.push({
        url: `${BASE}/ladders/${platform.value}/${category}`,
        lastModified: new Date(),
        changeFrequency: "daily",
        priority: 0.7,
      });
      for (const game of gamesForCategory(category, platform.value)) {
        entries.push({
          url: `${BASE}/ladders/${platform.value}/${category}/${game.value}`,
          lastModified: new Date(),
          changeFrequency: "daily",
          priority: 0.75,
        });
        for (const ladder of laddersForGame(category, game.value)) {
          for (const page of ["rankings", "rules"]) {
            entries.push({
              url: `${BASE}/ladders/${platform.value}/${category}/${game.value}/${ladder.slug}/${page}`,
              lastModified: new Date(),
              changeFrequency: "daily",
              priority: 0.65,
            });
          }
        }
      }
    }
  }

  return entries;
}
