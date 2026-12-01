export function validateTimezone(value: string): string {
  const zone = value.trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format();
    return zone;
  } catch {
    throw new Error("Invalid timezone.");
  }
}

export function nextRunAt(schedule: string, from = new Date()): string {
  const value = schedule.trim().toLowerCase();
  const interval = value.match(/^(?:every\s+)?(\d+)\s+minutes?$/) ?? value.match(/^interval:(\d+)$/);
  if (interval) {
    const minutes = Math.min(10080, Math.max(1, Number(interval[1]) || 60));
    return new Date(from.getTime() + minutes * 60_000).toISOString();
  }
  if (value === "weekly") return new Date(from.getTime() + 7 * 86400_000).toISOString();
  if (value === "monthly") return new Date(from.getTime() + 30 * 86400_000).toISOString();
  return new Date(from.getTime() + 86400_000).toISOString();
}