"use client";

import { useEffect, useState, type FormEvent } from "react";
import { parseGbAiSchedule, type GbAiScheduleItem } from "@/lib/gbAiSchedule";

export default function SchedulePanel({ identity }: { identity: string }) {
  const [items, setItems] = useState<GbAiScheduleItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"task" | "reminder">("task");
  const [due, setDue] = useState("");
  const storageKey = `gb-ai-schedule:${identity}`;

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      try {
        const raw = localStorage.getItem(storageKey);
        const schedule = raw === null ? [] : parseGbAiSchedule(JSON.parse(raw));
        if (active) setItems(schedule);
      } catch {
        if (active) {
          setLoadFailed(true);
          setError("Your saved schedule could not be loaded. It has not been overwritten. Check browser storage permissions or restore the saved data.");
        }
      } finally {
        if (active) setLoaded(true);
      }
    });
    return () => { active = false; };
  }, [storageKey]);

  function save(next: GbAiScheduleItem[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setItems(next);
      setError("");
      return true;
    } catch {
      setError("The schedule could not be saved. Check browser storage permissions or available space and try again.");
      return false;
    }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    if (!loaded || loadFailed) return;
    const time = new Date(due);
    if (!title.trim() || !due || !Number.isFinite(time.getTime())) {
      setError("Enter a title and a valid due date and time.");
      return;
    }
    if (items.length >= 100) {
      setError("Your planner holds up to 100 items. Remove an old item before adding another.");
      return;
    }
    if (save([...items, { id: crypto.randomUUID(), title: title.trim(), kind, dueAt: time.toISOString(), completed: false }])) {
      setTitle("");
      setDue("");
    }
  }

  const sorted = [...items].sort((a, b) => Number(a.completed) - Number(b.completed) || Date.parse(a.dueAt) - Date.parse(b.dueAt));
  return (
    <section className="gai-context-panel gai-schedule" aria-label="AI task and reminder schedule">
      <header><h2>Schedule</h2><span>Saved in this browser only</span></header>
      <form onSubmit={add}>
        <label className="gai-sr-only" htmlFor="gai-schedule-title">Task or reminder title</label>
        <input id="gai-schedule-title" placeholder="Task or reminder..." value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} required disabled={!loaded || loadFailed} />
        <label className="gai-sr-only" htmlFor="gai-schedule-kind">Item type</label>
        <select id="gai-schedule-kind" value={kind} onChange={(event) => setKind(event.target.value === "reminder" ? "reminder" : "task")} disabled={!loaded || loadFailed}><option value="task">AI task</option><option value="reminder">Reminder</option></select>
        <div className="gai-schedule-date"><label htmlFor="gai-schedule-due">Due (your local time)</label><input id="gai-schedule-due" type="datetime-local" value={due} onChange={(event) => setDue(event.target.value)} required disabled={!loaded || loadFailed} /></div>
        <button type="submit" disabled={!loaded || loadFailed}>Add to schedule</button>
      </form>
      {error && <p className="gai-schedule-error" role="alert">{error}</p>}
      <div className="gai-schedule-items">
        {!loaded ? <p role="status">Loading schedule...</p> : !loadFailed && sorted.length === 0 ? <p>No tasks or reminders planned yet.</p> : sorted.map((item) => (
          <article key={item.id} className={item.completed ? "gai-schedule-complete" : ""}>
            <div><strong>{item.title}</strong><span>{item.kind === "task" ? "AI task" : "Reminder"} &middot; {new Date(item.dueAt).toLocaleString()}</span></div>
            <button onClick={() => save(items.map((entry) => entry.id === item.id ? { ...entry, completed: !entry.completed } : entry))} aria-label={`${item.completed ? "Reopen" : "Complete"} ${item.title}`}>{item.completed ? "Reopen" : "Done"}</button>
            <button onClick={() => { if (window.confirm(`Remove "${item.title}" from your schedule?`)) save(items.filter((entry) => entry.id !== item.id)); }} aria-label={`Remove ${item.title}`}>Remove</button>
          </article>
        ))}
      </div>
      <p className="gai-schedule-note">Planning only. No automatic reminders or AI execution.</p>
    </section>
  );
}
