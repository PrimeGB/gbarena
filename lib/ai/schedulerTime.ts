export function validateTimezone(value: string): string {
  const zone = value.trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format();
    return zone;
  } catch {
    throw new Error("Invalid timezone.");
  }
}

function parseField(field: string, min: number, max: number): Set<number> {
  const values = new Set<number>();
  for (const part of field.split(",")) {
    const [rawRange, rawStep] = part.split("/");
    const step = rawStep ? Number(rawStep) : 1;
    if (!Number.isInteger(step) || step < 1) throw new Error("Invalid cron step.");
    let start = min;
    let end = max;
    if (rawRange !== "*") {
      const range = rawRange.split("-");
      start = Number(range[0]);
      end = range.length > 1 ? Number(range[1]) : (rawStep ? max : start);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) {
        throw new Error("Invalid cron range.");
      }
    }
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values;
}

function parseCron(expression: string): { minutes: Set<number>; hours: Set<number>; days: Set<number>; months: Set<number>; weekdays: Set<number>; dayAny: boolean; weekdayAny: boolean } {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) throw new Error("Cron must have five fields.");
  return {
    minutes: parseField(fields[0], 0, 59),
    hours: parseField(fields[1], 0, 23),
    days: parseField(fields[2], 1, 31),
    months: parseField(fields[3], 1, 12),
    weekdays: parseField(fields[4], 0, 6),
    dayAny: fields[2].startsWith("*"),
    weekdayAny: fields[4].startsWith("*"),
  };
}

function zonedParts(date: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const hour = get("hour");
  const minute = get("minute");
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, hour, minute, weekday };
}

function nextCronRun(expression: string, from: Date, timeZone: string): string {
  const cron = parseCron(expression);
  const start = Math.floor(from.getTime() / 60_000) * 60_000 + 60_000;
  const limit = start + 366 * 86400_000;
  for (let time = start; time <= limit; time += 60_000) {
    const parts = zonedParts(new Date(time), timeZone);
    if (!cron.minutes.has(parts.minute)) continue;
    if (!cron.hours.has(parts.hour)) continue;
    if (!cron.months.has(parts.month)) continue;
    const dayMatch = cron.dayAny || cron.days.has(parts.day);
    const weekdayMatch = cron.weekdayAny || cron.weekdays.has(parts.weekday);
    const dayMatches =
      cron.dayAny && cron.weekdayAny
        ? true
        : cron.dayAny
          ? weekdayMatch
          : cron.weekdayAny
            ? dayMatch
            : dayMatch || weekdayMatch;
    if (!dayMatches) continue;
    return new Date(time).toISOString();
  }
  throw new Error("No cron run found within one year.");
}

export function nextRunAt(schedule: string, from = new Date(), timeZone = "UTC"): string {
  const zone = validateTimezone(timeZone);
  const value = schedule.trim().toLowerCase();
  const interval = value.match(/^(?:every\s+)?(\d+)\s+minutes?$/) ?? value.match(/^interval:(\d+)$/);
  if (interval) {
    const minutes = Math.min(10080, Math.max(1, Number(interval[1]) || 60));
    return new Date(from.getTime() + minutes * 60_000).toISOString();
  }
  if (value === "weekly") return new Date(from.getTime() + 7 * 86400_000).toISOString();
  if (value === "monthly") return new Date(from.getTime() + 30 * 86400_000).toISOString();
  if (value === "daily") return new Date(from.getTime() + 86400_000).toISOString();
  return nextCronRun(value, from, zone);
}