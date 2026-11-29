import type { JobListing, SearchProvider, SearchQuery } from "../types.js";
import { getSandboxUrl } from "../sandbox/server.js";

export const sandboxProvider: SearchProvider = {
  name: "sandbox",
  available: () => Boolean(getSandboxUrl()),
  unavailableReason: () => "Sandbox job board is not running; call sandbox_start first.",
  async search(q: SearchQuery): Promise<JobListing[]> {
    const base = getSandboxUrl();
    if (!base) throw new Error("Sandbox job board is not running");
    const url = new URL("/api/jobs", base);
    url.searchParams.set("q", q.query);
    url.searchParams.set("location", q.location ?? "");
    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Sandbox search failed with HTTP ${res.status}`);
    return (await res.json()) as JobListing[];
  },
};
