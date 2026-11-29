import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { bf6TeamLadders } from "./lib/bf6TeamLadders";

const nextConfig = (phase: string): NextConfig => ({
  distDir: phase === PHASE_DEVELOPMENT_SERVER || process.env.VERCEL === "1" ? ".next" : ".next-build",
  async redirects() {
    const bf6Redirects = Object.keys(bf6TeamLadders).flatMap((slug) => [
      {
        source: `/ladders/:platform/battlefield/battlefield-6/${slug}/:page(rankings|rules)`,
        destination: "/ladders/:platform/battlefield/battlefield-6/team/:page",
        permanent: false,
      },
      ...["/team-hub", "/teams/create", "/matches/create", "/matches/finder"].map((source) => ({
        source,
        has: [
          { type: "query" as const, key: "category", value: "battlefield" },
          { type: "query" as const, key: "game", value: "battlefield-6" },
          { type: "query" as const, key: "ladder", value: slug },
        ],
        destination: `${source}?ladder=team`,
        permanent: false,
      })),
    ]);
    return [
      { source: "/forum", destination: "/forums", permanent: true },
      {
        source: "/ladders/:platform(pc|xbox|playstation)/battlefield/redsec",
        destination: "/ladders/:platform/battlefield/battlefield-6/redsec/rankings",
        permanent: false,
      },
      {
        source: "/ladders/:platform(pc|xbox|playstation)/battlefield/redsec/:page(rankings|rules)",
        destination: "/ladders/:platform/battlefield/battlefield-6/redsec/:page",
        permanent: false,
      },
      {
        source: "/ladders/:platform(pc|xbox|playstation)/battlefield/redsec/:ladder(singles|duos|team|redsec)/:page(rankings|rules)",
        destination: "/ladders/:platform/battlefield/battlefield-6/redsec/:page",
        permanent: false,
      },
      {
        source: "/ladders/:platform(pc|xbox|playstation)/battlefield/battlefield-6/redsec",
        destination: "/ladders/:platform/battlefield/battlefield-6/redsec/rankings",
        permanent: false,
      },
      ...["/team-hub", "/teams/create", "/matches/create", "/matches/finder"].map((source) => ({
        source,
        has: [
          { type: "query" as const, key: "category", value: "battlefield" },
          { type: "query" as const, key: "game", value: "redsec" },
        ],
        destination: `${source}?game=battlefield-6&ladder=redsec`,
        permanent: false,
      })),
      ...bf6Redirects,
    ];
  },
});

export default nextConfig;
