import { getConfig } from "../config.js";
import type { JobListing, SearchProvider, SearchQuery } from "../types.js";
import { adzunaProvider } from "./adzuna.js";
import { joobleProvider } from "./jooble.js";
import { sandboxProvider } from "./sandbox.js";

export interface SourceResult {
  name: string;
  ok: boolean;
  count: number;
  error?: string;
}

export const providers: SearchProvider[] = [sandboxProvider, adzunaProvider, joobleProvider];

const WEB_SEARCH_HINT = "You can also use your own web search and pass job URLs to application_open.";

export function listProviders(): { name: string; available: boolean; reason?: string }[] {
  const sandboxMode = getConfig().mode === "sandbox";
  return providers.map((provider) => {
    if (sandboxMode && provider.name !== "sandbox") {
      return { name: provider.name, available: false, reason: "Disabled in sandbox mode." };
    }
    const available = provider.available();
    return {
      name: provider.name,
      available,
      ...(available ? {} : { reason: provider.unavailableReason?.() ?? "Provider is unavailable." }),
    };
  });
}

function selectedProviders(q: SearchQuery): SearchProvider[] {
  const modeAllowed = getConfig().mode === "sandbox" ? providers.filter((p) => p.name === "sandbox") : providers;
  if (!q.sources?.length) return modeAllowed;
  const wanted = new Set(q.sources.map((name) => name.trim().toLowerCase()));
  return modeAllowed.filter((provider) => wanted.has(provider.name.toLowerCase()));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function unavailableSource(provider: SearchProvider): SourceResult {
  const reason = provider.unavailableReason?.() ?? "Provider is unavailable.";
  return { name: provider.name, ok: false, count: 0, error: `${reason} ${WEB_SEARCH_HINT}` };
}

const TRACKING_PARAM = /^(utm_.*|ref|refid|source|src|from|trk|tk|gclid|fbclid)$/i;

function normaliseUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
    return url.toString().replace(/\/+$/, "");
  } catch {
    return raw.split("#", 1)[0].trim().replace(/\/+$/, "");
  }
}

function titleCompanyKey(job: JobListing): string {
  return `${job.title}|${job.company}`.trim().toLowerCase().replace(/\s+/g, " ");
}

function interleaveDedupe(resultSets: JobListing[][], limit: number): JobListing[] {
  const seenUrls = new Set<string>();
  const seenTitleCompany = new Set<string>();
  const cursors = resultSets.map(() => 0);
  const jobs: JobListing[] = [];

  while (jobs.length < limit) {
    let progressed = false;
    for (let sourceIndex = 0; sourceIndex < resultSets.length && jobs.length < limit; sourceIndex++) {
      const results = resultSets[sourceIndex];
      let job: JobListing | undefined;
      while (cursors[sourceIndex] < results.length) {
        const candidate = results[cursors[sourceIndex]++];
        const urlKey = normaliseUrl(candidate.url);
        const nameKey = titleCompanyKey(candidate);
        if ((urlKey && seenUrls.has(urlKey)) || (nameKey !== "|" && seenTitleCompany.has(nameKey))) continue;
        if (urlKey) seenUrls.add(urlKey);
        if (nameKey !== "|") seenTitleCompany.add(nameKey);
        job = candidate;
        break;
      }
      if (job) {
        jobs.push(job);
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return jobs;
}

export async function searchJobs(q: SearchQuery): Promise<{ jobs: JobListing[]; sources: SourceResult[] }> {
  const limit = Math.max(Math.trunc(q.limit ?? 20), 1);
  const candidates = selectedProviders(q);
  const runnable = candidates.filter((provider) => provider.available());

  if (runnable.length === 0) {
    return { jobs: [], sources: candidates.map(unavailableSource) };
  }

  const settled = await Promise.allSettled(runnable.map((provider) => provider.search({ ...q, limit })));
  const sources: SourceResult[] = [];
  const resultSets: JobListing[][] = [];

  for (let i = 0; i < settled.length; i++) {
    const provider = runnable[i];
    const result = settled[i];
    if (result.status === "fulfilled") {
      sources.push({ name: provider.name, ok: true, count: result.value.length });
      resultSets.push(result.value);
    } else {
      sources.push({ name: provider.name, ok: false, count: 0, error: errorMessage(result.reason) });
    }
  }

  return { jobs: interleaveDedupe(resultSets, limit), sources };
}
