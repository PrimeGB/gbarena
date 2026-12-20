import type { Metadata } from "next";
import { ladderMetadata, ladderRouteIsSupported } from "../../../../../lib/ladderSeo";
import { notFound } from "next/navigation";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ platform: string; category: string; game: string }>;
}): Promise<Metadata> {
  const { platform, category, game } = await params;
  if (!ladderRouteIsSupported(platform, category, game)) return {};
  return ladderMetadata(platform, category, game);
}

export default async function LadderGameLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ platform: string; category: string; game: string }>;
}) {
  const { platform, category, game } = await params;
  if (!ladderRouteIsSupported(platform, category, game)) notFound();
  return children;
}
