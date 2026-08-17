import type { Source } from "./index.js";

// LIVE hackathons from Devpost's public API — real data, no auth, no LLM cost.
// This is the kind of cheap, deterministic source you want doing the heavy lifting.
interface DevpostHackathon {
  title: string;
  url: string;
  prize_amount?: string; // contains HTML, e.g. "$<span ...>50,000</span>"
  submission_period_dates?: string;
  displayed_location?: { location?: string };
  themes?: { name: string }[];
  registrations_count?: number;
  time_left_to_submission?: string;
  open_state?: string;
}

const stripHtml = (s?: string): string => (s ?? "").replace(/<[^>]*>/g, "").trim();

export const devpostSource: Source = async () => {
  const res = await fetch("https://devpost.com/api/hackathons?status[]=open&page=1", {
    headers: { "user-agent": "Mozilla/5.0 (Pulse loop)" },
  });
  if (!res.ok) throw new Error(`devpost http ${res.status}`);
  const json = (await res.json()) as { hackathons?: DevpostHackathon[] };

  return (json.hackathons ?? []).map((h) => {
    const prize = stripHtml(h.prize_amount) || "—";
    const loc = h.displayed_location?.location ?? "online";
    const themes = (h.themes ?? []).map((t) => t.name).join(", ");
    return {
      title: h.title,
      url: h.url,
      source: "devpost",
      summary: `${prize} prize · ${h.submission_period_dates ?? "dates TBA"} · ${loc}${themes ? ` · ${themes}` : ""}`,
      meta: {
        prize,
        dates: h.submission_period_dates,
        location: loc,
        themes,
        registrations: h.registrations_count,
        time_left: h.time_left_to_submission,
      },
    };
  });
};
