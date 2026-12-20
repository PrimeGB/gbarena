import type { Metadata } from "next";
import { ladderMetadata, ladderRouteIsSupported } from "../../../../../../lib/ladderSeo";
import { notFound } from "next/navigation";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ platform: string; category: string; game: string; ladder: string }>;
}): Promise<Metadata> {
  const { platform, category, game, ladder } = await params;
  if (!ladderRouteIsSupported(platform, category, game, ladder)) return {};
  return ladderMetadata(platform, category, game, ladder);
}

export default async function LadderLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ platform: string; category: string; game: string; ladder: string }>;
}) {
  const { platform, category, game, ladder } = await params;
  if (!ladderRouteIsSupported(platform, category, game, ladder)) notFound();
  return children;
}
