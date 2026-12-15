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
  const src = buildLadderWidgetUrl(baseUrl, params).replace(/&/g, "&amp;");
  return `<iframe src="${src}" width="100%" height="${height}" style="border:0;border-radius:12px;overflow:hidden" loading="lazy" title="GameBattles ladder rankings"></iframe>`;
}

export function formatWinRate(wins: number, losses: number): string {
  const total = wins + losses;
  if (!total) return "—";
  return `${((wins / total) * 100).toFixed(1)}%`;
}
