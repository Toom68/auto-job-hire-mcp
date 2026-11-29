import type { JobListing, SearchProvider, SearchQuery } from "../types.js";

interface JoobleJob {
  id?: string | number;
  title?: string;
  company?: string;
  location?: string;
  link?: string;
  salary?: string;
  updated?: string;
  type?: string;
  snippet?: string;
}

function stripHtml(html: string | undefined): string {
  return (html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export const joobleProvider: SearchProvider = {
  name: "jooble",
  available: () => Boolean(process.env.JOOBLE_API_KEY),
  unavailableReason: () => "Set JOOBLE_API_KEY to enable Jooble search.",
  async search(q: SearchQuery): Promise<JobListing[]> {
    const key = process.env.JOOBLE_API_KEY;
    if (!key) throw new Error("JOOBLE_API_KEY is not set");

    const res = await fetch(`https://jooble.org/api/${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        keywords: q.query,
        location: q.location ?? "",
        radius: q.radiusKm == null ? "" : String(q.radiusKm),
        page: "1",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Jooble search failed with HTTP ${res.status}`);
    const body = (await res.json()) as { jobs?: JoobleJob[] };

    return (body.jobs ?? []).map((job) => ({
      id: String(job.id ?? ""),
      source: "jooble",
      title: job.title ?? "",
      company: job.company ?? "",
      location: job.location ?? "",
      url: job.link ?? "",
      salary: job.salary || undefined,
      postedAt: job.updated,
      employmentType: job.type,
      snippet: stripHtml(job.snippet),
    }));
  },
};
