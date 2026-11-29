import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getConfig } from "./config.js";
import type { ApplicationRecord, Profile } from "./types.js";

function ensureHome(): string {
  const home = path.resolve(getConfig().home);
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.chmodSync(home, 0o700);
  return home;
}

function homeFile(name: string): string {
  return path.join(ensureHome(), name);
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(file: string, data: unknown): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
    fs.chmodSync(file, 0o600);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

export function loadProfile(): Profile | null {
  return readJson<Profile | null>(homeFile("profile.json"), null);
}

export function saveProfile(p: Partial<Profile>, merge = true): Profile {
  const merged = { ...(merge ? loadProfile() ?? {} : {}), ...p } as Profile;
  const required = ["firstName", "lastName", "email", "phone"] as const;
  const missing = required.filter((key) => typeof merged[key] !== "string" || merged[key].trim() === "");
  if (missing.length) throw new Error(`Missing required profile fields: ${missing.join(", ")}`);
  writeJson(homeFile("profile.json"), merged);
  return merged;
}

function applicationsFile(): string {
  return homeFile("applications.jsonl");
}

function readApplications(): ApplicationRecord[] {
  let text: string;
  try {
    text = fs.readFileSync(applicationsFile(), "utf8");
  } catch {
    return [];
  }
  const records: ApplicationRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line) as ApplicationRecord);
    } catch {}
  }
  return records;
}

export function logApplication(r: ApplicationRecord): void {
  const file = applicationsFile();
  fs.appendFileSync(file, `${JSON.stringify(r)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

export function listApplications(limit = 50): ApplicationRecord[] {
  return readApplications().reverse().slice(0, limit);
}

function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = "";
    u.pathname = u.pathname.replace(/\/+$/, "") || "/";
    return u.toString();
  } catch {
    const noHash = raw.split("#", 1)[0];
    const q = noHash.indexOf("?");
    const beforeQuery = q === -1 ? noHash : noHash.slice(0, q);
    return beforeQuery.replace(/\/+$/, "") + (q === -1 ? "" : noHash.slice(q));
  }
}

export function alreadyApplied(url: string): ApplicationRecord | undefined {
  const wanted = normalizeUrl(url);
  return readApplications()
    .reverse()
    .find((r) => (r.status === "submitted" || r.status === "unknown") && normalizeUrl(r.url) === wanted);
}

export function documentsDir(): string {
  const dir = path.join(ensureHome(), "documents");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  return dir;
}

export function importDocument(srcPath: string): string {
  const source = path.resolve(srcPath);
  const dest = path.join(documentsDir(), path.basename(source));
  if (source !== dest) fs.copyFileSync(source, dest);
  fs.chmodSync(dest, 0o600);
  return dest;
}
