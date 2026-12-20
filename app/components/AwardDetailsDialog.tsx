"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import AwardArt from "../awards/AwardArt";

export type EarnedAwardDetails = {
  id: number;
  name: string;
  award_group: string;
  granted_at: string;
  reason: string | null;
};

type CatalogAward = {
  name: string;
  purpose: string;
  ownership_count?: number;
  rarity?: string;
  recently_earned?: boolean;
};

type ShareNavigator = Navigator & {
  canShare?: (data: ShareData) => boolean;
  share?: (data: ShareData) => Promise<void>;
};

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function awardShareSvg(name: string, group: string) {
  const safeName = escapeXml(name);
  const safeGroup = escapeXml(group);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#112c43"/><stop offset=".65" stop-color="#08111b"/><stop offset="1" stop-color="#020509"/></linearGradient><radialGradient id="glow"><stop stop-color="#f2c14e" stop-opacity=".8"/><stop offset="1" stop-color="#f2c14e" stop-opacity="0"/></radialGradient></defs>
    <rect width="1080" height="1080" rx="36" fill="url(#bg)"/>
    <circle cx="540" cy="430" r="330" fill="url(#glow)" opacity=".22"/>
    <path d="M540 165l68 96 116-38 24 119 116 23-42 112 72 92-92 72-23 116-119-24-96 68-96-68-119 24-23-116-92-72 72-92-42-112 116-23 24-119 116 38z" fill="#d6ad4d" stroke="#ffe69a" stroke-width="10"/>
    <path d="M540 235l54 78 92-30 20 96 92 18-34 90 58 73-74 58-18 92-96-20-78 54-78-54-96 20-18-92-74-58 58-73-34-90 92-18 20-96 92 30z" fill="#07111b" stroke="#6f92b2" stroke-width="8"/>
    <text x="540" y="610" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-size="58" font-weight="800">${safeName}</text>
    <text x="540" y="670" text-anchor="middle" fill="#f2c14e" font-family="Arial,sans-serif" font-size="28" font-weight="800" letter-spacing="4">${safeGroup.toUpperCase()}</text>
    <text x="540" y="920" text-anchor="middle" fill="#d7e6f2" font-family="Arial,sans-serif" font-size="30" font-weight="700">GAMEBATTLES AWARD</text>
  </svg>`;
}

function AwardPurpose({ purpose }: { purpose: string }) {
  const concise = purpose.replace(/^Awarded automatically (?:when|after) you ([a-z])/i, (_, first: string) => first.toUpperCase());
  const sentences = concise.trim().split(/(?<=[.!?])\s+(?=[A-Z0-9])/);

  if (sentences.length === 1) return <span>{sentences[0]}</span>;
  return <ul className="award-purpose-list">{sentences.map((sentence, index) => <li key={index}>{sentence}</li>)}</ul>;
}

export function useAwardCatalog(enabled: boolean) {
  const [catalog, setCatalog] = useState<CatalogAward[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || catalog) return;
    let active = true;
    void supabase.rpc("staff_public_award_catalog").then(
      ({ data, error: catalogError }) => {
        if (!active) return;
        if (catalogError) setError(`Award details could not be loaded: ${catalogError.message}`);
        else {
          setCatalog((data || []) as CatalogAward[]);
          setError("");
        }
      },
      (failure: unknown) => {
        if (active) setError(`Award details could not be loaded: ${failure instanceof Error ? failure.message : "Unexpected error"}`);
      }
    );
    return () => { active = false; };
  }, [enabled, catalog, attempt]);

  return { catalog, error, retry: () => { setError(""); setAttempt((value) => value + 1); } };
}

export function AwardHoverDetails({ award, playerName, catalogState, id }: {
  award: EarnedAwardDetails;
  playerName: string;
  catalogState: ReturnType<typeof useAwardCatalog>;
  id: string;
}) {
  const purpose = catalogState.catalog?.find((item) => item.name === award.name)?.purpose;
  const date = new Date(award.granted_at);

  return (
    <div className="pf-award-tooltip" role="tooltip" id={id}>
      <strong>{award.name}</strong>
      {catalogState.error ? <span>Award description could not be loaded. Click to see the error and retry.</span>
        : !catalogState.catalog ? <span>Loading award details...</span>
          : purpose ? <AwardPurpose purpose={purpose} /> : <span>Award description is unavailable.</span>}
      <span className="pf-award-tooltip-meta">Earned by {playerName} · {Number.isFinite(date.getTime()) ? <time dateTime={award.granted_at}>{date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}</time> : "Date unavailable"}</span>
    </div>
  );
}

export default function AwardDetailsDialog({ award, playerName, onClose, catalogState }: {
  award: EarnedAwardDetails | null;
  playerName: string;
  onClose: () => void;
  catalogState?: ReturnType<typeof useAwardCatalog>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [shareStatus, setShareStatus] = useState("");
  const isOpen = award !== null;
  const localCatalog = useAwardCatalog(isOpen && !catalogState);
  const { catalog, error, retry } = catalogState || localCatalog;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) dialog.showModal();
    else if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  const purpose = catalog?.find((item) => item.name === award?.name)?.purpose;
  const date = award ? new Date(award.granted_at) : null;
  const validDate = date && Number.isFinite(date.getTime());
  const specificReason = award?.name !== "GB-OG" && award?.reason && !award.reason.startsWith("Awarded automatically:") ? award.reason : null;

  async function copyAwardShareText() {
    if (!award) return;
    const text = `${playerName} earned ${award.name} on GameBattles.`;
    try {
      await navigator.clipboard.writeText(text);
      setShareStatus("Share text copied.");
    } catch {
      setShareStatus("Clipboard access was not available.");
    }
  }

  async function shareAwardCard() {
    if (!award) return;
    const svg = awardShareSvg(award.name, award.award_group);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const file = new File([blob], `${award.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase()}-award.svg`, { type: "image/svg+xml" });
    const shareNavigator = navigator as ShareNavigator;
    try {
      if (shareNavigator.share && (!shareNavigator.canShare || shareNavigator.canShare({ files: [file] }))) {
        await shareNavigator.share({
          title: `${award.name} — GameBattles`,
          text: `${playerName} earned ${award.name} on GameBattles.`,
          files: [file],
        });
        setShareStatus("Award card shared.");
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      URL.revokeObjectURL(url);
      setShareStatus("Award card downloaded.");
    } catch {
      setShareStatus("Award sharing was cancelled or unavailable.");
    }
  }

  return (
    <>
      <dialog className="award-details-dialog" ref={dialogRef} aria-labelledby="award-details-title" onClose={() => {
        onClose();
      }}>
        {award && (
          <>
            <div className="award-details-head">
              <span>{award.award_group}</span>
              <button type="button" onClick={() => dialogRef.current?.close()} aria-label="Close award details">×</button>
            </div>
            <div className="award-details-art"><AwardArt name={award.name} group={award.award_group} height={120} /></div>
            <h2 id="award-details-title">{award.name}</h2>
            <div className="award-details-info">
              <h3>{award.name === "GB-OG" ? "Awarded for" : "How to earn it"}</h3>
              {error ? (
                <p role="alert">{error} <button type="button" onClick={retry}>Try again</button></p>
              ) : !catalog ? <p>Loading award details...</p>
                : purpose ? <div className="award-details-purpose"><AwardPurpose purpose={purpose} /></div>
                  : <p>Award description is unavailable.</p>}
              {specificReason && <><h3>Awarded for</h3><p>{specificReason}</p></>}
              <div className="award-details-recipient">
                <div><h3>Earned by</h3><p>{playerName}</p></div>
                <div><h3>Date earned</h3>{validDate && date
                  ? <p><time dateTime={award.granted_at}>{date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}</time></p>
                  : <p>Unavailable</p>}</div>
              </div>
              <div className="award-share-actions">
                <button type="button" onClick={() => void shareAwardCard()}>Share award card</button>
                <button type="button" onClick={() => void copyAwardShareText()}>Copy share text</button>
              </div>
              {shareStatus && <p className="award-share-status" role="status">{shareStatus}</p>}
            </div>
          </>
        )}
      </dialog>
      <style>{`
        .award-details-dialog{box-sizing:border-box;width:min(400px,calc(100% - 32px));max-height:calc(100% - 32px);margin:auto;padding:0;border:1px solid #416d90;border-radius:6px;background:#081521;color:#d7e6f2;font-family:Tahoma,Verdana,Arial,sans-serif;box-shadow:0 16px 50px #000b}
        .award-details-dialog::backdrop{background:rgba(0,0,0,.78)}
        .award-details-head{display:flex;align-items:center;justify-content:space-between;padding:9px 13px;background:linear-gradient(#173c5a,#0c2336);color:#e0bb68;font-size:10px;font-weight:bold;letter-spacing:.08em;text-transform:uppercase}
        .award-details-head button{width:30px;height:30px;border:0;background:transparent;color:#d7e6f2;font-size:24px;line-height:1;cursor:pointer}
        .award-details-art{display:flex;justify-content:center;align-items:center;min-height:130px;padding:8px;background:radial-gradient(circle,#173c59,#081521 70%)}
        .award-details-dialog h2{margin:0;padding:4px 16px 12px;color:#fff;text-align:center;font-size:18px}
        .award-details-info{padding:0 20px 20px}
        .award-details-info h3{margin:16px 0 6px;color:#e0bb68;font-size:10px;text-transform:uppercase;letter-spacing:.08em}
        .award-details-info p,.award-details-purpose{margin:0;color:#d7e6f2;font-size:13px;line-height:1.6;overflow-wrap:anywhere}
        .award-details-purpose .award-purpose-list{margin:0;padding-left:18px;list-style:disc}
        .award-details-purpose .award-purpose-list li + li{margin-top:5px}
        .award-details-purpose .award-purpose-list li::marker{color:#e0bb68}
        .award-details-recipient{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:16px;padding-top:2px;border-top:1px solid #26435a}
        .award-details-recipient h3{margin-top:12px}
        .award-share-actions{display:flex;gap:8px;margin-top:16px}
        .award-share-actions button{flex:1;min-height:38px;padding:8px;border:1px solid #4f7899;border-radius:4px;background:#10283a;color:#dcecf7;font-size:11px;font-weight:800;cursor:pointer}
        .award-share-actions button:hover{border-color:#e0bb68;color:#fff}
        .award-share-status{margin:8px 0 0!important;color:#9ce2bd!important;font-size:11px!important;text-align:center}
        .award-details-info button{border:0;background:transparent;color:#80c8ff;font:inherit;text-decoration:underline;cursor:pointer}
        .award-details-dialog button:focus-visible{outline:2px solid #80c8ff;outline-offset:2px}
      `}</style>
    </>
  );
}
