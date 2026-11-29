import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getConfig, resetConfig } from "./config.js";
import { extractResumeText } from "./resume.js";
import {
  alreadyApplied,
  documentsDir,
  importDocument,
  listApplications,
  loadProfile,
  logApplication,
  saveProfile,
} from "./store.js";
import type { ApplicationRecord } from "./types.js";

let home: string;

function mode(file: string): number {
  return fs.statSync(file).mode & 0o777;
}

function record(overrides: Partial<ApplicationRecord>): ApplicationRecord {
  return {
    id: "app-1",
    url: "https://jobs.example.com/apply/123",
    title: "Crew Member",
    status: "submitted",
    mode: "dry-run",
    at: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  home = fs.mkdtempSync(os.tmpdir() + "/ajh-");
  process.env.JOBHIRE_HOME = home;
  resetConfig();
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  delete process.env.JOBHIRE_HOME;
  resetConfig();
});

describe("profile store", () => {
  it("merges profiles by default and validates required fields after merging", () => {
    expect(loadProfile()).toBeNull();
    expect(() => saveProfile({ firstName: "Test" })).toThrow(/lastName, email, phone/);
    expect(fs.existsSync(path.join(home, "profile.json"))).toBe(false);

    const saved = saveProfile({
      firstName: "Test",
      lastName: "Applicant",
      email: "test@example.com",
      phone: "0400 000 000",
    });
    expect(saved.firstName).toBe("Test");

    const merged = saveProfile({ city: "Testville" });
    expect(merged).toMatchObject({
      firstName: "Test",
      lastName: "Applicant",
      email: "test@example.com",
      phone: "0400 000 000",
      city: "Testville",
    });
    expect(loadProfile()?.city).toBe("Testville");

    const replaced = saveProfile(
      { firstName: "Test", lastName: "Applicant", email: "test@example.com", phone: "0400 000 000" },
      false,
    );
    expect(replaced.city).toBeUndefined();
  });

  it("keeps JOBHIRE_HOME and stored files private", () => {
    saveProfile({
      firstName: "Test",
      lastName: "Applicant",
      email: "test@example.com",
      phone: "0400 000 000",
    });
    expect(getConfig().home).toBe(home);
    expect(mode(home)).toBe(0o700);
    expect(mode(path.join(home, "profile.json"))).toBe(0o600);
  });
});

describe("application log", () => {
  it("lists newest first and matches submitted or unknown URLs without hashes or trailing slashes", () => {
    logApplication(record({ id: "old", url: "https://jobs.example.com/apply/123?src=board#step" }));
    logApplication(record({ id: "unknown", status: "unknown", url: "https://jobs.example.com/apply/999" }));
    logApplication(record({ id: "not-final", status: "reviewed", url: "https://jobs.example.com/reviewed" }));

    expect(listApplications(2).map((r) => r.id)).toEqual(["not-final", "unknown"]);
    expect(mode(path.join(home, "applications.jsonl"))).toBe(0o600);

    expect(alreadyApplied("https://jobs.example.com/apply/123?src=board")?.id).toBe("old");
    expect(alreadyApplied("https://jobs.example.com/apply/123/?src=board#later")?.id).toBe("old");
    expect(alreadyApplied("https://jobs.example.com/apply/123?src=other")).toBeUndefined();
    expect(alreadyApplied("https://jobs.example.com/apply/999#confirm")?.id).toBe("unknown");
    expect(alreadyApplied("https://jobs.example.com/reviewed")).toBeUndefined();
  });
});

describe("documents", () => {
  it("imports documents into a private documents directory, keeping the basename and overwriting", () => {
    const source = path.join(home, "resume.txt");
    fs.writeFileSync(source, "first version");
    const imported = importDocument(source);

    expect(imported).toBe(path.join(home, "documents", "resume.txt"));
    expect(path.isAbsolute(imported)).toBe(true);
    expect(fs.readFileSync(imported, "utf8")).toBe("first version");
    expect(mode(documentsDir())).toBe(0o700);
    expect(mode(imported)).toBe(0o600);

    fs.writeFileSync(source, "second version");
    expect(importDocument(source)).toBe(imported);
    expect(fs.readFileSync(imported, "utf8")).toBe("second version");
  });
});

describe("resume text extraction", () => {
  it("extracts text files and normalises whitespace", async () => {
    const file = path.join(home, "resume.txt");
    fs.writeFileSync(file, "  Test Applicant\n\n\n\nCafe worker for one year\r\n");
    await expect(extractResumeText(file)).resolves.toBe("Test Applicant\n\nCafe worker for one year");
  });

  it("throws for missing files and unsupported extensions", async () => {
    await expect(extractResumeText(path.join(home, "missing.txt"))).rejects.toThrow(/not found/);
    const unsupported = path.join(home, "resume.exe");
    fs.writeFileSync(unsupported, "not a resume");
    await expect(extractResumeText(unsupported)).rejects.toThrow(/Unsupported resume extension/);
  });
});
