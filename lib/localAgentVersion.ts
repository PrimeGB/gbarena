export function nextVersion(current: unknown, expected: number): number | null {
  const value = current == null ? 0 : current;
  return Number.isSafeInteger(value) && Number.isSafeInteger(expected) && expected >= 0 &&
    value === expected && expected < Number.MAX_SAFE_INTEGER ? expected + 1 : null;
}

export function claimAllowed(status: unknown, recover: boolean): boolean {
  if (status === "done" || status === "failed") return false;
  return status === "pending" || (recover && (status === "claimed" || status === "running"));
}