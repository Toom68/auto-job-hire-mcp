import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfig } from "../config.js";
import { adzunaProvider } from "./adzuna.js";
import { searchJobs } from "./index.js";
import { joobleProvider } from "./jooble.js";
import { sandboxProvider } from "./sandbox.js";

const sandboxServerMock = vi.hoisted(() => ({ getSandboxUrl: vi.fn() }));
vi.mock("../sandbox/server.js", () => ({ getSandboxUrl: sandboxServerMock.getSandboxUrl }));

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("job search providers", () => {
  let home: string;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "ajh-"));
    process.env.JOBHIRE_HOME = home;
    delete process.env.JOBHIRE_MODE;
    delete process.env.ADZUNA_APP_ID;
    delete process.env.ADZUNA_APP_KEY;
    delete process.env.ADZUNA_COUNTRY;
    delete process.env.JOOBLE_API_KEY;
    resetConfig();
    sandboxServerMock.getSandboxUrl.mockReset();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("maps Adzuna results and sends the expected query", async () => {
    process.env.ADZUNA_APP_ID = "test-app-id";
    process.env.ADZUNA_APP_KEY = "test-app-key";
    fetchMock.mockResolvedValue(jsonResponse({
      results: [{
        id: 123,
        title: "<strong>Crew</strong> Member",
        company: { display_name: "Burger Barn" },
        location: { display_name: "Sydney NSW" },
        redirect_url: "https://jobs.example.test/adzuna-crew",
        salary_min: 50000,
        salary_max: 60000,
        created: "2026-11-20T10:00:00Z",
        contract_time: "part_time",
        description: `<p>${"x".repeat(320)}</p>`,
      }],
    }));

    const jobs = await adzunaProvider.search({ query: "crew", location: "Sydney", radiusKm: 25, limit: 3 });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [input, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    const url = new URL(String(input));
    expect(url.pathname).toBe("/v1/api/jobs/au/search/1");
    expect(url.searchParams.get("app_id")).toBe("test-app-id");
    expect(url.searchParams.get("app_key")).toBe("test-app-key");
    expect(url.searchParams.get("what")).toBe("crew");
    expect(url.searchParams.get("where")).toBe("Sydney");
    expect(url.searchParams.get("distance")).toBe("25");
    expect(url.searchParams.get("results_per_page")).toBe("3");
    expect(url.searchParams.get("content-type")).toBe("application/json");
    expect(init.signal).toBeInstanceOf(AbortSignal);

    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      id: "123",
      source: "adzuna",
      title: "Crew Member",
      company: "Burger Barn",
      location: "Sydney NSW",
      url: "https://jobs.example.test/adzuna-crew",
      salary: "$50000 - $60000",
      postedAt: "2026-11-20T10:00:00Z",
      employmentType: "part_time",
    });
    expect(jobs[0].snippet).toHaveLength(300);
  });

  it("maps Jooble results and posts the expected JSON body", async () => {
    process.env.JOOBLE_API_KEY = "test-jooble-key";
    fetchMock.mockResolvedValue(jsonResponse({
      jobs: [{
        id: "j1",
        title: "Barista",
        company: "Bean There",
        location: "Melbourne VIC",
        link: "https://jobs.example.test/jooble-barista",
        salary: "$30/hr",
        updated: "2026-11-21",
        type: "casual",
        snippet: "<p>Making <b>coffee</b> &amp; food</p>",
      }],
    }));

    const jobs = await joobleProvider.search({ query: "barista", location: "Melbourne", radiusKm: 10 });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [input, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(input).toBe("https://jooble.org/api/test-jooble-key");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      keywords: "barista",
      location: "Melbourne",
      radius: "10",
      page: "1",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(jobs[0]).toMatchObject({
      id: "j1",
      source: "jooble",
      title: "Barista",
      company: "Bean There",
      location: "Melbourne VIC",
      url: "https://jobs.example.test/jooble-barista",
      salary: "$30/hr",
      postedAt: "2026-11-21",
      employmentType: "casual",
      snippet: "Making coffee & food",
    });
  });

  it("uses the local sandbox jobs endpoint only when the sandbox URL exists", async () => {
    const listing = {
      id: "sb1",
      source: "sandbox",
      title: "Crew Member – Burger Barn",
      company: "Burger Barn",
      location: "Sydney",
      url: "http://127.0.0.1:4321/jobs/sb1",
    };
    sandboxServerMock.getSandboxUrl.mockReturnValue("http://127.0.0.1:4321");
    fetchMock.mockResolvedValue(jsonResponse([listing]));

    expect(sandboxProvider.available()).toBe(true);
    const jobs = await sandboxProvider.search({ query: "crew", location: "Sydney" });

    expect(jobs).toEqual([listing]);
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://127.0.0.1:4321/api/jobs?q=crew&location=Sydney");
  });

  it("never calls external providers in sandbox mode, even when their keys are set", async () => {
    process.env.JOBHIRE_MODE = "sandbox";
    process.env.ADZUNA_APP_ID = "test-app-id";
    process.env.ADZUNA_APP_KEY = "test-app-key";
    process.env.JOOBLE_API_KEY = "test-jooble-key";
    resetConfig();
    sandboxServerMock.getSandboxUrl.mockReturnValue(undefined);

    const result = await searchJobs({ query: "crew", location: "Sydney" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.jobs).toEqual([]);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({ name: "sandbox", ok: false, count: 0 });
  });

  it("dedupes by normalized URL and title/company while interleaving sources", async () => {
    process.env.ADZUNA_APP_ID = "test-app-id";
    process.env.ADZUNA_APP_KEY = "test-app-key";
    process.env.JOOBLE_API_KEY = "test-jooble-key";
    fetchMock.mockImplementation((input: unknown) => {
      const url = String(input);
      if (url.includes("adzuna.com")) {
        return Promise.resolve(jsonResponse({
          results: [
            {
              id: "a1",
              title: "Crew Member",
              company: { display_name: "Burger Barn" },
              location: { display_name: "Sydney" },
              redirect_url: "https://jobs.example.test/a?utm_source=test#top",
            },
            {
              id: "a2",
              title: "Retail Assistant",
              company: { display_name: "ShopCo" },
              location: { display_name: "Sydney" },
              redirect_url: "https://jobs.example.test/b",
            },
          ],
        }));
      }
      return Promise.resolve(jsonResponse({
        jobs: [
          {
            id: "j1",
            title: "crew member",
            company: "burger barn",
            location: "Sydney",
            link: "https://other.example.test/title-copy",
          },
          {
            id: "j2",
            title: "Different title",
            company: "OtherCo",
            location: "Sydney",
            link: "https://jobs.example.test/a?ref=jooble#details",
          },
          {
            id: "j3",
            title: "Barista",
            company: "Bean There",
            location: "Sydney",
            link: "https://jobs.example.test/c",
          },
        ],
      }));
    });

    const result = await searchJobs({ query: "crew", location: "Sydney", limit: 10 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.jobs.map((job) => `${job.source}:${job.id}`)).toEqual(["adzuna:a1", "jooble:j3", "adzuna:a2"]);
    expect(result.sources).toEqual([
      { name: "adzuna", ok: true, count: 2 },
      { name: "jooble", ok: true, count: 3 },
    ]);
  });

  it("returns configuration guidance when no provider is available", async () => {
    const result = await searchJobs({ query: "crew" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.jobs).toEqual([]);
    const byName = Object.fromEntries(result.sources.map((source) => [source.name, source]));
    expect(byName.adzuna.error).toContain("ADZUNA_APP_ID");
    expect(byName.adzuna.error).toContain("ADZUNA_APP_KEY");
    expect(byName.jooble.error).toContain("JOOBLE_API_KEY");
    expect(byName.jooble.error).toContain("application_open");
  });
});
