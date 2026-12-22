export type NewsCategory = {
  slug: string;
  title: string;
  intro: string;
  showInMenu?: boolean;
  items: {
    label: string;
    availability?: "LIVE" | "IN DEVELOPMENT" | "PLANNED";
    title: string;
    description: string;
    link?: string;
    linkLabel?: string;
  }[];
};

export const acceptedSuggestions = [
  {
    title: "Top Clips community section",
    suggestion: "Create a community space for sharing clips and standout moments.",
    suggestedBy: "Not recorded",
    implementation: "A dedicated Top Clips category is available in the forums.",
    status: "Available now",
    link: "/forums#top-clips",
    linkLabel: "Visit Top Clips",
  },
];

export const newsCategories: NewsCategory[] = [
  {
    slug: "player-spotlights",
    title: "Player Spotlights",
    intro: "Community stories about players, rivalries and competitive progress.",
    items: [
      {
        label: "Community Series",
        title: "How GameBattles Player Spotlights work",
        description: "Spotlights highlight a player's competitive interests, favorite game, team and accomplishments without publishing private account or gaming ID information.",
        link: "/members",
        linkLabel: "Discover players",
      },
      {
        label: "Share a Story",
        title: "Nominate a positive community story",
        description: "Use the community suggestions route to recommend a player spotlight, a rivalry or a useful competitive gaming moment for staff review.",
        link: "/suggestions",
        linkLabel: "Submit a suggestion",
      },
    ],
  },
  {
    slug: "team-spotlights",
    title: "Team Spotlights",
    intro: "Meet teams, learn how they compete and follow their ladder progress.",
    items: [
      {
        label: "Team Stories",
        title: "Explore active communities",
        description: "Team stories can showcase a roster, supported game, platform, wins and recent match progress using information already visible on team pages.",
        link: "/teams/top",
        linkLabel: "Browse top teams",
      },
      {
        label: "Recruit",
        title: "Find the right teammates",
        description: "Use team recruiting and the members directory to find compatible players without exposing private gaming IDs.",
        link: "/recruit",
        linkLabel: "Visit recruiting",
      },
    ],
  },
  {
    slug: "community-milestones",
    title: "Community Milestones",
    intro: "Verified achievements, platform growth and meaningful community moments.",
    items: [
      {
        label: "Milestone",
        title: "Celebrate participation and progress",
        description: "Community milestones recognize visible achievements such as active ladder participation, completed matches, awards and seasonal results.",
        link: "/activity",
        linkLabel: "Open the activity feed",
      },
      {
        label: "Season Results",
        title: "Review archived competition",
        description: "Season hubs and Hall of Fame results provide verified context for community competition milestones.",
        link: "/seasons",
        linkLabel: "Visit the Season Hub",
      },
    ],
  },
  {
    slug: "competitive-guides",
    title: "Competitive Guides",
    intro: "Clear guides for rules, ladders, match setup and competitive play.",
    items: [
      {
        label: "Getting Started",
        title: "Choose a game and enter a ladder",
        description: "Start with the getting-started guide, link a gaming account and choose a supported game and platform.",
        link: "/getting-started",
        linkLabel: "Read the beginner guide",
      },
      {
        label: "Match Rules",
        title: "Understand the match format",
        description: "Each ladder page links to its rules and rankings so players can verify requirements before creating or accepting a match.",
        link: "/ladders",
        linkLabel: "Browse ladders",
      },
    ],
  },
  {
    slug: "new-player-guides",
    title: "New Player Guides",
    intro: "Simple paths for account setup, teams, matches and first achievements.",
    items: [
      {
        label: "Account",
        title: "Set up your GameBattles profile",
        description: "Create an account, complete profile details and use the profile gaming accounts area to add supported IDs.",
        link: "/join",
        linkLabel: "Join GameBattles",
      },
      {
        label: "First Competition",
        title: "Find a ladder and prepare for a match",
        description: "Review the selected format, join or create a team, confirm roster requirements and open match rules before play.",
        link: "/ladders",
        linkLabel: "Find a ladder",
      },
      {
        label: "Awards",
        title: "Discover achievements",
        description: "Visit the award catalog to see automatic, seasonal and staff-reviewed achievements.",
        link: "/awards",
        linkLabel: "Explore awards",
      },
    ],
  },
  {
    slug: "upcoming-updates",
    title: "Upcoming Updates",
    intro: "Recent launches and upcoming GameBattles improvements.",
    items: [
      {
        label: "Competition",
        availability: "LIVE",
        title: "More ways to settle it 1v1",
        description: "Challenge a friend or rival, build your record, and show who came out on top. The Season Hub and recognition challenges add more ways to compete beyond just points.",
        link: "/teams/create",
        linkLabel: "Create a team and get started",
      },
      {
        label: "Creator Program",
        availability: "LIVE",
        title: "Affiliate and Ambassador profile styles",
        description: "Active Affiliates can choose a preset for their profile's top section, while Ambassadors can customize the full profile finish. Illustrated concept artwork is not a screenshot of the available presets.",
        link: "/profile/creator-style",
        linkLabel: "Explore the Creator Style Vault",
      },
      {
        label: "Community",
        availability: "LIVE",
        title: "Community feed and follows",
        description: "Follow players and teams, see following and follower counts on player profiles, and react to and share match results, team wins, awards, and other community moments.",
        link: "/activity",
        linkLabel: "Open the activity feed",
      },
      {
        label: "Community Cups",
        title: "Free weekly Community Cups",
        description: "The original announcement described Saturday Community Cups and winner rewards. Check the tournament hub for currently scheduled events and their details.",
        link: "/tournaments",
        linkLabel: "Browse tournaments",
      },
      {
        label: "Mobile",
        availability: "LIVE",
        title: "Easier mobile entry",
        description: "The homepage highlights active competitions and gives new players a clearer path to get started.",
        link: "/tournaments",
        linkLabel: "Find a competition",
      },
      {
        label: "Competition",
        availability: "LIVE",
        title: "Browse current competitions",
        description: "Explore the live catalog of ladders, tournaments, and competitions across all platforms.",
        link: "/ladders",
        linkLabel: "Browse ladders",
      },
    ],
  },
  {
    slug: "accepted-suggestions",
    title: "Accepted Suggestions",
    intro: "Community ideas selected for GameBattles improvements.",
    items: [],
  },
  {
    slug: "new-ladders",
    title: "New Ladders",
    showInMenu: false,
    intro: "Ladder availability and competition updates across supported platforms.",
    items: [
      {
        label: "New Ladders",
        title: "More games, more ways to compete",
        description: "New game-specific ladders are available for fighting, sports, tactical and hero shooters, chess, and eFootball. Fortnite Box Fights also has a dedicated 1v1 ladder, with formats and match settings tailored to each game.",
        link: "/ladders",
        linkLabel: "Find your game",
      },
      {
        label: "Ladder Catalog",
        title: "Browse games and platforms",
        description: "The catalog groups available ladders by platform, game, and category.",
        link: "/ladders",
        linkLabel: "Open the ladder catalog",
      },
      {
        label: "Game-specific",
        title: "Find the right competition",
        description: "Team links open the ladder pages relevant to that team's game and platform.",
      },
    ],
  },
  {
    slug: "tournaments",
    title: "Tournaments",
    showInMenu: false,
    intro: "Tournament announcements and entry points for GameBattles events.",
    items: [
      {
        label: "Tournament Hub",
        title: "Browse all tournaments",
        description: "See available events across games, or open a game-specific tournament page from a team.",
        link: "/tournaments",
        linkLabel: "View all tournaments",
      },
      {
        label: "Game-specific",
        title: "No active event?",
        description: "Game-specific tournament pages still explain the status and link back to the full event list.",
      },
    ],
  },
  {
    slug: "top-clips",
    title: "Top Clips",
    showInMenu: false,
    intro: "Community clips and standout competitive moments.",
    items: [
      {
        label: "Community",
        title: "Share a clip",
        description: "Use the Top Clips forum category to share standout moments with the community.",
        link: "/forums#top-clips",
        linkLabel: "Open the Top Clips forum",
      },
    ],
  },
  {
    slug: "rule-changes",
    title: "Rule Changes",
    intro: "Important rule information for accounts, teams, matches, and tournaments.",
    items: [
      {
        label: "Current Rules",
        title: "Review the community and match rules",
        description: "Check the current rules for fair play, proof, disputes, accounts, and tournament participation.",
        link: "/rules",
        linkLabel: "Read the full rules",
      },
      {
        label: "Announcements",
        title: "Rule updates will be posted here",
        description: "This category is the place to find noteworthy changes when the rules are updated.",
      },
    ],
  },
];

export const newsContentTemplates = [
  {
    type: "Player Spotlight",
    fields: ["Player", "Game", "Platform", "Team", "Competitive highlight", "Community quote"],
  },
  {
    type: "Team Spotlight",
    fields: ["Team", "Game", "Platform", "Roster", "Recent result", "Team goal"],
  },
  {
    type: "Community Milestone",
    fields: ["Milestone", "Verified evidence", "Date", "Participant summary", "Next target"],
  },
  {
    type: "Competitive Guide",
    fields: ["Game", "Format", "Requirements", "Rules link", "Common mistakes", "Next step"],
  },
  {
    type: "New Player Guide",
    fields: ["Goal", "Prerequisites", "Steps", "Recommended ladder", "Related feature"],
  },
] as const;

export const newsMenuCategories = newsCategories.filter((category) => category.showInMenu !== false);
