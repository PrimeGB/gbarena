export type GbAiScheduleItem = {
  id: string;
  title: string;
  kind: "task" | "reminder";
  dueAt: string;
  completed: boolean;
};

export function parseGbAiSchedule(value: unknown): GbAiScheduleItem[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error("The saved schedule is invalid.");
  const ids = new Set<string>();
  return value.map((item: unknown) => {
    if (typeof item !== "object" || item === null ||
      !("id" in item) || typeof item.id !== "string" || !item.id || ids.has(item.id) ||
      !("title" in item) || typeof item.title !== "string" || !item.title.trim() || item.title.length > 160 ||
      !("kind" in item) || (item.kind !== "task" && item.kind !== "reminder") ||
      !("dueAt" in item) || typeof item.dueAt !== "string" || !Number.isFinite(Date.parse(item.dueAt)) ||
      !("completed" in item) || typeof item.completed !== "boolean") {
      throw new Error("The saved schedule is invalid.");
    }
    ids.add(item.id);
    return { id: item.id, title: item.title, kind: item.kind, dueAt: item.dueAt, completed: item.completed };
  });
}
