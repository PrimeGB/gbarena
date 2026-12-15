type PlayerWidgetProps = {
  username: string;
  profileUrl: string;
  ladderRank: string | number;
  wins: number;
  losses: number;
  winRate: string;
  recentResults: ("W" | "L")[];
  ghostByteSrc: string;
};

export function GameBattlesPlayerWidget({
  username,
  profileUrl,
  ladderRank,
  wins,
  losses,
  winRate,
  recentResults,
  ghostByteSrc,
}: PlayerWidgetProps) {
  const stats = [
    { label: "LADDER RANK", value: `#${ladderRank}` },
    { label: "WINS", value: wins },
    { label: "LOSSES", value: losses },
    { label: "WIN RATE", value: winRate },
  ];

  return (
    <section className="gb-widget">
      <header className="gb-widget-header">
        <div>
          <div className="gb-brand">GAMEBATTLES</div>
          <div className="gb-tagline">
            WHERE GAMING FINDS ITS EDGE
          </div>
        </div>
        <span className="gb-widget-label">PLAYER PROFILE</span>
      </header>

      <div className="gb-widget-body">
        <div className="gb-ghost-frame">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ghostByteSrc} alt="GameBattles GhostByte" width={160} />
        </div>

        <div className="gb-player-info">
          <h2>{username}</h2>
          <span className="gb-player-type">
            COMPETITIVE PLAYER
          </span>
          <p>GameBattles profile and verified public stats</p>

          <div className="gb-stat-grid">
            {stats.map((stat) => (
              <div className="gb-stat" key={stat.label}>
                <span>{stat.label}</span>
                <strong>{stat.value}</strong>
              </div>
            ))}
          </div>

          <div className="gb-recent">
            <span>RECENT RESULTS</span>
            <strong>{recentResults.join("  •  ")}</strong>
          </div>
        </div>
      </div>

      <footer className="gb-widget-footer">
        <a href={profileUrl} target="_blank" rel="noopener noreferrer">
          VIEW GAMEBATTLES PROFILE ↗
        </a>
      </footer>
    </section>
  );
}
