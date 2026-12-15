const PARAM_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const WIDGET_DEFAULTS = {
  category: "call-of-duty",
  game: "black-ops-6",
  ladder: "team",
} as const;

export type LadderWidgetParams = {
  category: string;
  game: string;
  ladder: string;
};

export function sanitizeWidgetParam(value: string | null | undefined, fallback: string): string {
  const v = (value ?? "").trim().toLowerCase();
  return PARAM_RE.test(v) ? v : fallback;
}

export function parseLadderWidgetParams(params: {
  category?: string | null;
  game?: string | null;
  ladder?: string | null;
}): LadderWidgetParams {
  return {
    category: sanitizeWidgetParam(params.category, WIDGET_DEFAULTS.category),
    game: sanitizeWidgetParam(params.game, WIDGET_DEFAULTS.game),
    ladder: sanitizeWidgetParam(params.ladder, WIDGET_DEFAULTS.ladder),
  };
}

export function buildLadderWidgetUrl(baseUrl: string, params: LadderWidgetParams): string {
  const base = baseUrl.replace(/\/+$/, "");
  const q = new URLSearchParams({
    category: params.category,
    game: params.game,
    ladder: params.ladder,
  });
  return `${base}/widget/ladder?${q.toString()}`;
}

export function buildEmbedSnippet(baseUrl: string, params: LadderWidgetParams, height = 520): string {
  return buildGenericEmbedSnippet(buildLadderWidgetUrl(baseUrl, params), height, "GameBattles ladder rankings");
}

export function buildGenericEmbedSnippet(srcUrl: string, height = 520, title = "GameBattles widget"): string {
  const src = srcUrl.replace(/&/g, "&amp;");
  return `<iframe src="${src}" width="100%" height="${height}" style="border:0;border-radius:12px;overflow:hidden" loading="lazy" sandbox="allow-scripts allow-same-origin" title="${title}"></iframe>`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sanitizeTeamId(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  return UUID_RE.test(v) ? v.toLowerCase() : null;
}

export function buildTeamWidgetUrl(baseUrl: string, teamId: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/widget/team?team=${encodeURIComponent(teamId)}`;
}

export function buildResultsWidgetUrl(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/widget/results`;
}

export function formatWinRate(wins: number, losses: number): string {
  const total = wins + losses;
  if (!total) return "—";
  return `${((wins / total) * 100).toFixed(1)}%`;
}
