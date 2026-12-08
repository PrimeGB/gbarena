// Keep a few image slides between the program promotions.
export const CURATED_SLIDES: string[] = [
  "https://images.unsplash.com/photo-1593305841991-05c297ba4575?q=80&w=1600&auto=format&fit=crop",
  "/retro-systems/retro-lan-room.png",
  "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/2933620/header.jpg",
];

export type NewPromoKind =
  | "rivalry" | "teammate" | "friends" | "rematch"
  | "event-bracket" | "event-night" | "event-community"
  | "construction" | "blueprint" | "slow-start" | "good-things"
  | "game-showcase"
  | "affiliate-awards" | "affiliate-community" | "affiliate-creator";

export const NEW_PROMOS: Record<NewPromoKind, {
  category: "rivalry" | "event" | "construction" | "games" | "affiliate";
  tag: string;
  title: string;
  highlight: string;
  body: string;
  href: string;
  action: string;
  bannerTitle: string;
  bannerText: string;
}> = {
  rivalry: {
    category: "rivalry", tag: "The rivalry starts here", title: "Think you're", highlight: "better?",
    body: "Settle it on the ladder. Create a team, choose a solos ladder and challenge your rival.",
    href: "/teams/create", action: "Create a team", bannerTitle: "SETTLE THE RIVALRY", bannerText: "Take it to the solos ladder.",
  },
  teammate: {
    category: "rivalry", tag: "Teammates. Rivals. Legends.", title: "Teammate talking", highlight: "big?",
    body: "Take the debate into a 1v1. Create your solos team and let the match do the talking.",
    href: "/teams/create", action: "Create a team", bannerTitle: "TEAMMATE VS TEAMMATE", bannerText: "Take the debate to a 1v1.",
  },
  friends: {
    category: "rivalry", tag: "Friends make the best rivals", title: "Your friends.", highlight: "Your matchup.",
    body: "Challenge a friend on a solos ladder and make every game a story worth telling.",
    href: "/teams/create", action: "Create a team", bannerTitle: "FRIENDS FACE OFF", bannerText: "Create a team and play 1v1.",
  },
  rematch: {
    category: "rivalry", tag: "Keep the rivalry going", title: "Play. Rematch.", highlight: "Keep score.",
    body: "The match page shows the head-to-head record between the same two teams. Who will lead the series?",
    href: "/teams/create", action: "Create a team", bannerTitle: "THE RECORD REMEMBERS", bannerText: "Build your head-to-head rivalry.",
  },
  "event-bracket": {
    category: "event", tag: "Your idea. Our help.", title: "Your friends.", highlight: "Our bracket.",
    body: "Want a 16-player single-elimination tournament? Tell us your idea and staff can discuss hosting it.",
    href: "/tournaments/request", action: "Request an event", bannerTitle: "YOUR OWN BRACKET", bannerText: "Ask us to host your event.",
  },
  "event-night": {
    category: "event", tag: "Make game night an event", title: "Bring the crew.", highlight: "We'll talk format.",
    body: "Planning a friendly tournament? Send us the game, player count and format you have in mind.",
    href: "/tournaments/request", action: "Tell us your idea", bannerTitle: "GAME NIGHT, UPGRADED", bannerText: "Plan a friendly tournament.",
  },
  "event-community": {
    category: "event", tag: "Community tournaments", title: "A tournament", highlight: "for your people.",
    body: "Friends, teammates or your community: ask staff about hosting a friendly event together.",
    href: "/tournaments/request", action: "Request an event", bannerTitle: "YOUR COMMUNITY EVENT", bannerText: "Tell staff what you have in mind.",
  },
  construction: {
    category: "construction", tag: "Always improving", title: "Built to keep", highlight: "getting better.",
    body: "GameBattles is constantly refined — new ladders, features and improvements ship regularly for the community.",
    href: "/suggestions", action: "Share an idea", bannerTitle: "ALWAYS IMPROVING", bannerText: "Help shape what's next.",
  },
  blueprint: {
    category: "construction", tag: "Competitive gaming is here", title: "The competition", highlight: "starts now.",
    body: "Play ladders, enter tournaments, track rankings and find your next match. Join the community competitions already happening across GameBattles.",
    href: "/suggestions", action: "Send feedback", bannerTitle: "THE COMPETITION STARTS NOW", bannerText: "Ladders, tournaments and community play.",
  },
  "slow-start": {
    category: "construction", tag: "A message from GameBattles", title: "Sorry for the", highlight: "slow start.",
    body: "We appreciate you being here. We're building something worthy of your time, and your patience means a lot.",
    href: "/forums/1", action: "See site updates", bannerTitle: "SORRY FOR THE SLOW START", bannerText: "We're just getting started.",
  },
  "good-things": {
    category: "construction", tag: "Built for the long game", title: "Good things", highlight: "take time.",
    body: "Lasting rivalries, real competition and a stronger community are worth building right. Thanks for growing with us.",
    href: "/forums/1", action: "See site updates", bannerTitle: "GOOD THINGS TAKE TIME", bannerText: "An active future is ahead.",
  },
  "game-showcase": {
    category: "games", tag: "New ladders, more ways to compete", title: "Your game.", highlight: "Your ladder.",
    body: "Explore new game-specific ladders, team formats, settings and standings across GameBattles.",
    href: "/ladders", action: "Explore the ladders", bannerTitle: "MORE GAMES. MORE LADDERS.", bannerText: "Find your next competition.",
  },
  "affiliate-awards": {
    category: "affiliate", tag: "Community recognition", title: "Help us grow.", highlight: "Get recognized.",
    body: "Help build GameBattles by bringing players together. We celebrate community contributors with profile recognition and awards as the platform grows.",
    href: "/ambassadors", action: "Explore recognition", bannerTitle: "HELP US GROW", bannerText: "Build together. Get recognized.",
  },
  "affiliate-community": {
    category: "affiliate", tag: "Your crew. Your legacy.", title: "Bring your people.", highlight: "Make your mark.",
    body: "Invite your crew to compete together, build a community on GameBattles and work toward ambassador recognition.",
    href: "/ambassadors", action: "Learn how", bannerTitle: "MAKE YOUR MARK", bannerText: "Become a GameBattles affiliate.",
  },
  "affiliate-creator": {
    category: "affiliate", tag: "Creators welcome", title: "Your community.", highlight: "Your spotlight.",
    body: "Bring your community to GameBattles. Help players find their next match and earn recognition as your crew grows.",
    href: "/ambassadors", action: "See the program", bannerTitle: "CREATORS WELCOME", bannerText: "Build with GameBattles.",
  },
};

export const NEW_PROMO_KINDS = Object.keys(NEW_PROMOS) as NewPromoKind[];

export type HeroPromoKind = "discord" | "invite" | "challenges" | "tournaments" | "ambassadors" | "building";

export type HeroSlide =
  | { kind: "image"; src: string }
  | { kind: HeroPromoKind | NewPromoKind };

export function isNewPromoKind(kind: HeroPromoKind | NewPromoKind): kind is NewPromoKind {
  return Object.prototype.hasOwnProperty.call(NEW_PROMOS, kind);
}

export function buildHeroRotation(images: string[]): HeroSlide[] {
  const promos: (HeroPromoKind | NewPromoKind)[] = [
    "rivalry", "slow-start", "event-bracket", "affiliate-awards", "teammate", "game-showcase", "construction",
    "tournaments", "event-night", "friends", "affiliate-community", "discord",
    "rematch", "good-things", "blueprint", "event-community", "challenges", "affiliate-creator",
    "ambassadors", "invite", "building",
  ];
  const slides: HeroSlide[] = [];
  for (let index = 0; index < promos.length; index += 1) {
    slides.push({ kind: promos[index] });
    const start = Math.floor(index * images.length / promos.length);
    const end = Math.floor((index + 1) * images.length / promos.length);
    for (let imageIndex = start; imageIndex < end; imageIndex += 1) {
      slides.push({ kind: "image", src: images[imageIndex] });
    }
  }
  return slides;
}

export function nextHeroSlideIndex(slides: HeroSlide[], current: number, loadedImages: ReadonlySet<string>, direction: 1 | -1 = 1): number {
  for (let offset = 1; offset <= slides.length; offset += 1) {
    const next = (current + direction * offset + slides.length * offset) % slides.length;
    const slide = slides[next];
    if (slide.kind !== "image" || loadedImages.has(slide.src)) return next;
  }
  return current;
}

export async function getHeroSlides(): Promise<string[]> {
  return CURATED_SLIDES;
}
