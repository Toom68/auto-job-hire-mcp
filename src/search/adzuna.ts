import type { JobListing, SearchProvider, SearchQuery } from "../types.js";

interface AdzunaResult {
  id?: string | number;
  title?: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  redirect_url?: string;
  salary_min?: number;
  salary_max?: number;
  created?: string;
  contract_time?: string;
  description?: string;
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

function salary(min: number | undefined, max: number | undefined): string | undefined {
  return typeof min === "number" && typeof max === "number" ? `$${min} - $${max}` : undefined;
}

export const adzunaProvider: SearchProvider = {
  name: "adzuna",
  available: () => Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY),
  unavailableReason: () => "Set ADZUNA_APP_ID and ADZUNA_APP_KEY to enable Adzuna search.",
  async search(q: SearchQuery): Promise<JobListing[]> {
    const appId = process.env.ADZUNA_APP_ID;
    const appKey = process.env.ADZUNA_APP_KEY;
    if (!appId || !appKey) throw new Error("ADZUNA_APP_ID and ADZUNA_APP_KEY are not set");

    const country = q.country || process.env.ADZUNA_COUNTRY || "au";
    const limit = Math.min(Math.max(Math.trunc(q.limit ?? 20), 1), 50);
    const url = new URL(`https://api.adzuna.com/v1/api/jobs/${encodeURIComponent(country)}/search/1`);
    url.searchParams.set("app_id", appId);
    url.searchParams.set("app_key", appKey);
    url.searchParams.set("what", q.query);
    url.searchParams.set("where", q.location ?? "");
    if (typeof q.radiusKm === "number") url.searchParams.set("distance", String(q.radiusKm));
    url.searchParams.set("results_per_page", String(limit));
    url.searchParams.set("content-type", "application/json");

    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Adzuna search failed with HTTP ${res.status}`);
    const body = (await res.json()) as { results?: AdzunaResult[] };

    return (body.results ?? []).map((r) => ({
      id: String(r.id ?? ""),
      source: "adzuna",
      title: stripHtml(r.title),
      company: r.company?.display_name ?? "",
      location: r.location?.display_name ?? "",
      url: r.redirect_url ?? "",
      salary: salary(r.salary_min, r.salary_max),
      postedAt: r.created,
      employmentType: r.contract_time,
      snippet: stripHtml(r.description).slice(0, 300),
    }));
  },
};
