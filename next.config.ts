import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { bf6TeamLadders } from "./lib/bf6TeamLadders";

const nextConfig = (phase: string): NextConfig => ({
  distDir: phase === PHASE_DEVELOPMENT_SERVER || process.env.VERCEL === "1" ? ".next" : ".next-build",
  async headers() {
    return [
      {
        // Community widget embeds must be frameable by external sites.
        // All other security headers stay identical; only framing is relaxed here.
        source: "/widget/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
          {
            key: "Content-Security-Policy-Report-Only",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data:",
              "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://discord.com https://*.workers.dev",
              "worker-src 'self' blob:",
              "frame-ancestors *",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
      {
        // Excludes /widget/* (handled by the embed-permissive block above).
        source: "/((?!widget).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
          {
            key: "Content-Security-Policy-Report-Only",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data:",
              "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://discord.com https://*.workers.dev",
              "worker-src 'self' blob:",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },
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
      { source: "/register", destination: "/join", permanent: false },
      { source: "/signup", destination: "/join", permanent: false },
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
