import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import type { Mode } from "./types.js";

function parseMode(v: string | undefined): Mode {
  if (v === "live" || v === "sandbox" || v === "dry-run") return v;
  return "dry-run";
}

export interface Config {
  mode: Mode;
  home: string;
  headless: boolean;
  /** Hosts that are always treated as sandbox (submits allowed, no real employer involved). */
  sandboxHosts: string[];
  maxSessions: number;
}

let cached: Config | undefined;

export function getConfig(): Config {
  if (cached) return cached;
  const home = process.env.JOBHIRE_HOME || path.join(os.homedir(), ".jobhire");
  fs.mkdirSync(home, { recursive: true });
  cached = {
    mode: parseMode(process.env.JOBHIRE_MODE),
    home,
    headless: process.env.JOBHIRE_HEADLESS !== "0",
    sandboxHosts: ["127.0.0.1", "localhost", "[::1]"],
    maxSessions: Number(process.env.JOBHIRE_MAX_SESSIONS || 6),
  };
  return cached;
}

/** For tests only. */
export function resetConfig(): void {
  cached = undefined;
}

export function isSandboxUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return getConfig().sandboxHosts.includes(u.hostname);
  } catch {
    return false;
  }
}
