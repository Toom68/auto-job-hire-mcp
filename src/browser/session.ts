import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { getConfig } from "../config.js";
import type { PageSnapshot, Profile } from "../types.js";
import { installGuard } from "./guard.js";

export interface Session {
  id: string;
  page: Page;
  context: BrowserContext;
  createdAt: number;
  values: Record<string, unknown>;
  fieldLabels: Record<string, string>;
  attachments: { fieldId: string; path: string; sha256: string }[];
  approval?: { payloadHash: string; origin: string; at: number; usedForSubmit: boolean };
  blockedRequests: { url: string; method: string; at: number }[];
  lastSnapshot?: PageSnapshot;
  sandboxOrigin?: string;
  startUrl?: string;
}

function launchHeadless(): boolean {
  if (process.env.JOBHIRE_HEADLESS === "1") return true;
  if (process.env.JOBHIRE_HEADLESS === "0") return false;
  return getConfig().mode === "sandbox";
}

export class BrowserManager {
  private browser?: Browser;
  private sessions = new Map<string, Session>();
  private nextId = 0;

  constructor(private opts: { getProfile: () => Profile | null; sandboxOrigin: () => string | undefined }) {}

  private async getBrowser(): Promise<Browser> {
    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.launch({ headless: launchHeadless() });
    }
    return this.browser;
  }

  async open(url: string): Promise<Session> {
    const cfg = getConfig();
    if (this.sessions.size >= cfg.maxSessions) throw new Error(`Maximum sessions open (${cfg.maxSessions})`);
    const browser = await this.getBrowser();
    const context = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width: 1280, height: 900 },
      locale: "en-AU",
    });
    const id = `s${++this.nextId}`;
    let session: Session | undefined;
    try {
      const page = await context.newPage();
      session = {
        id,
        page,
        context,
        createdAt: Date.now(),
        values: {},
        fieldLabels: {},
        attachments: [],
        blockedRequests: [],
        startUrl: url,
        sandboxOrigin: this.opts.sandboxOrigin(),
      };
      this.sessions.set(id, session);
      context.on("page", (p) => {
        if (session) session.page = p;
      });
      await installGuard(context, session, {
        mode: cfg.mode,
        getProfile: this.opts.getProfile,
        sandboxOrigin: session.sandboxOrigin,
      });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
      return session;
    } catch (err) {
      this.sessions.delete(id);
      await context.close().catch(() => {});
      throw err;
    }
  }

  get(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) throw new Error("Unknown session");
    return session;
  }

  list(): { id: string; url: string; title: string }[] {
    return [...this.sessions.values()].map((s) => ({
      id: s.id,
      url: s.page.url(),
      title: s.lastSnapshot?.title ?? "",
    }));
  }

  async close(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) return;
    this.sessions.delete(id);
    await session.context.close().catch(() => {});
  }

  async closeAll(): Promise<void> {
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.all(sessions.map((s) => s.context.close().catch(() => {})));
    if (this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = undefined;
    }
  }
}
