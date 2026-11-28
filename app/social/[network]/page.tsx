import Link from "next/link";
import { redirect } from "next/navigation";
import InfoPage from "../../components/InfoPage";
import { DISCORD_URL } from "../../../lib/social";

// Fill in the official channel URLs. A network with a URL shows a Join button.
const SOCIALS: Record<string, { name: string; url: string }> = {
  x: { name: "X / Twitter", url: "" },
  youtube: { name: "YouTube", url: "" },
  facebook: { name: "Facebook", url: "" },
  tiktok: { name: "TikTok", url: "https://www.tiktok.com/@gamebattlescommunity?lang=en" },
};

export default async function SocialPage({ params }: { params: Promise<{ network: string }> }) {
  const { network } = await params;
  if (network === "discord") redirect(DISCORD_URL);
  const social = SOCIALS[network];

  if (!social) {
    return (
      <InfoPage title="Social" eyebrow="Community">
        <p>That social channel does not exist. In the meantime, chat with the community in the <Link href="/forums">forums</Link>.</p>
      </InfoPage>
    );
  }

  return (
    <InfoPage title={social.name} eyebrow="Community">
      {social.url ? (
        <>
          <p>Join the GameBattles community on {social.name}.</p>
          <a
            href={social.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "inline-block",
              marginTop: 14,
              padding: "11px 22px",
              border: "1px solid #f2c14e",
              borderRadius: 999,
              background: "linear-gradient(#f2c14e,#c9951f)",
              color: "#111",
              fontSize: 13,
              fontWeight: 800,
              textTransform: "uppercase",
              textDecoration: "none",
              letterSpacing: ".04em",
            }}
          >
            Join {social.name}
          </a>
        </>
      ) : (
        <p>
          Our {social.name} channel is coming soon. In the meantime, find us and chat with the community in the <Link href="/forums">forums</Link>.
        </p>
      )}
    </InfoPage>
  );
}