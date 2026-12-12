/* eslint-disable @next/next/no-img-element -- ImageResponse renders the social card, not a page. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const socialImageSize = {
  width: 1200,
  height: 630,
};

export const socialImageAlt =
  "GameBattles logo - Where Gaming Finds Its Edge";

export async function renderSocialPreview() {
  const logo = await readFile(join(process.cwd(), "public", "logo.jpg"));
  const logoSource = `data:image/jpeg;base64,${logo.toString("base64")}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#000000",
        }}
      >
        <img
          src={logoSource}
          alt=""
          width={1200}
          height={630}
          style={{ width: "100%", height: "100%", objectFit: "contain" }}
        />
      </div>
    ),
    socialImageSize,
  );
}
