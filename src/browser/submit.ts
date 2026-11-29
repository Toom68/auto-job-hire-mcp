import { createHash, randomUUID } from "node:crypto";
import type { Frame, Locator, Page } from "playwright";
import { getConfig, isSandboxUrl } from "../config.js";
import { alreadyApplied, logApplication } from "../store.js";
import { APPROVAL_TTL_MS } from "./guard.js";
import type { ApplicationRecord } from "../types.js";
import type { Session } from "./session.js";

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = stable((value as Record<string, unknown>)[key]);
      if (v !== undefined) out[key] = v;
    }
    return out;
  }
  return value;
}

export function payloadHash(session: Session): string {
  const u = new URL(session.page.url());
  const payload = {
    origin: u.origin,
    path: u.pathname,
    values: stable(session.values),
    att: session.attachments.map((a) => `${a.fieldId}:${a.sha256}`).sort(),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function frameIndexFor(fieldId: string): number {
  const match = /^fr(\d+)-/.exec(fieldId);
  return match ? Number(match[1]) : 0;
}

function preferredFrame(session: Session): Frame {
  const frames = session.page.frames();
  const counts = new Map<number, number>();
  for (const fieldId of Object.keys(session.values)) {
    const index = Math.min(frameIndexFor(fieldId), Math.max(frames.length - 1, 0));
    counts.set(index, (counts.get(index) ?? 0) + 1);
  }
  let best = 0;
  let bestCount = -1;
  for (const [index, count] of counts) {
    if (count > bestCount || (count === bestCount && index < best)) {
      best = index;
      bestCount = count;
    }
  }
  return frames[best] ?? session.page.mainFrame();
}

async function firstVisible(frame: Frame, selector: string): Promise<Locator | null> {
  const items = frame.locator(selector);
  const count = await items.count().catch(() => 0);
  for (let i = 0; i < count; i++) {
    const item = items.nth(i);
    const disabled = await item.evaluate((el) => el.matches(":disabled") || el.getAttribute("aria-disabled") === "true").catch(() => true);
    if (!disabled && (await item.isVisible().catch(() => false))) return item;
  }
  return null;
}

async function regexSubmitButton(frame: Frame): Promise<Locator | null> {
  const items = frame.locator("button");
  const count = await items.count().catch(() => 0);
  for (let i = 0; i < count; i++) {
    const item = items.nth(i);
    if (!(await item.isVisible().catch(() => false))) continue;
    const text = ((await item.textContent().catch(() => "")) ?? "").replace(/\s+/g, " ").trim();
    if (/submit|send|apply|finish|complete/i.test(text)) return item;
  }
  return null;
}

async function findSubmitControl(frame: Frame): Promise<Locator | null> {
  return (
    (await firstVisible(frame, "button[type=submit]")) ??
    (await firstVisible(frame, "input[type=submit]")) ??
    (await firstVisible(frame, "form button:not([type])")) ??
    (await regexSubmitButton(frame))
  );
}

async function waitForSettle(page: Page, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  await page.waitForLoadState("load", { timeout: timeoutMs }).catch(() => {});
  const remaining = deadline - Date.now();
  if (remaining > 0) await page.waitForLoadState("networkidle", { timeout: remaining }).catch(() => {});
}

async function clickAndSettle(session: Session, frame: Frame, locator: Locator, timeoutMs: number): Promise<void> {
  const controller = new AbortController();
  const deadline = Date.now() + timeoutMs;
  const watchNavigation = (promise: Promise<unknown>) =>
    new Promise<boolean>((resolve) => {
      promise.then(() => resolve(true), () => {});
    });
  const options = { waitUntil: "load" as const, timeout: timeoutMs, signal: controller.signal };
  const navigations = [watchNavigation(frame.waitForNavigation(options))];
  if (frame !== session.page.mainFrame()) navigations.push(watchNavigation(session.page.waitForNavigation(options)));
  const navigation = Promise.race(navigations);
  let fallbackTimer: NodeJS.Timeout | undefined;
  const fallback = new Promise<boolean>((resolve) => {
    fallbackTimer = setTimeout(() => resolve(false), Math.min(1_000, timeoutMs));
  });
  await locator.click();
  await Promise.race([navigation, fallback]);
  if (fallbackTimer) clearTimeout(fallbackTimer);
  controller.abort();
  const remaining = deadline - Date.now();
  if (remaining > 0) await waitForSettle(session.page, remaining);
}

function isSandboxDestination(session: Session, origin: string, url: string): boolean {
  if (session.sandboxOrigin) return origin === session.sandboxOrigin;
  return isSandboxUrl(url);
}

export async function submitApplication(session: Session): Promise<{
  status: "submitted" | "unknown" | "refused";
  reason?: string;
  confirmationText?: string;
  url: string;
}> {
  const url = session.page.url();
  const origin = new URL(url).origin;
  const refuse = (reason: string) => ({ status: "refused" as const, reason, url });

  if (!session.approval) return refuse("No approval - run application_review first");
  if (session.approval.payloadHash !== payloadHash(session)) return refuse("Values changed after approval - review again");
  if (session.approval.usedForSubmit) return refuse("Approval has already been used for a submission");
  const mode = getConfig().mode;
  if (mode === "dry-run" && !isSandboxDestination(session, origin, url)) {
    return refuse("dry-run mode: set JOBHIRE_MODE=live to really submit");
  }
  const startUrl = session.startUrl ?? url;
  if (alreadyApplied(url) || alreadyApplied(startUrl)) return refuse("Already applied to this job");

  if (Date.now() - session.approval.at >= APPROVAL_TTL_MS) return refuse("Approval expired - review again");
  const approval = session.approval;
  approval.usedForSubmit = true;
  const frame = preferredFrame(session);
  const control = await findSubmitControl(frame);
  if (!control) {
    approval.usedForSubmit = false;
    return refuse("Could not find a submit control");
  }
  const blockedBefore = session.blockedRequests.length;
  const title = await session.page.title().catch(() => "");

  let clickError: string | undefined;
  try {
    await clickAndSettle(session, frame, control, 15_000);
  } catch (err) {
    clickError = err instanceof Error ? err.message : String(err);
  }

  const texts = await Promise.all(
    [frame, ...session.page.frames().filter((f) => f !== frame)].map((f) => f.evaluate(() => document.body?.innerText ?? "").catch(() => "")),
  );
  const confirmationText = texts.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n").slice(0, 600);
  const blocked = session.blockedRequests.slice(blockedBefore);
  if (blocked.length) {
    const where = [...new Set(blocked.map((b) => b.url.split("/").slice(0, 3).join("/")))].join(", ");
    clickError = `The page tried to send your details to ${where}, which you did not approve, so it was blocked. Run application_review again to approve that destination.`;
    approval.usedForSubmit = false;
  }
  const status = blocked.length
    ? ("refused" as const)
    : !clickError && /thank|received|success|submitted|application (has been )?sent/i.test(confirmationText)
      ? ("submitted" as const)
      : ("unknown" as const);
  const finalUrl = session.page.url();
  const values: Record<string, unknown> = {};
  for (const [fieldId, value] of Object.entries(session.values)) values[session.fieldLabels[fieldId] || fieldId] = value;

  const record: ApplicationRecord = {
    id: randomUUID(),
    url: startUrl,
    title,
    status,
    mode,
    at: new Date().toISOString(),
    values,
    confirmationText,
    note: clickError ? `click error: ${clickError}` : finalUrl !== startUrl ? `final url: ${finalUrl}` : undefined,
  };
  logApplication(record);
  return { status, confirmationText, url: finalUrl, ...(clickError ? { reason: clickError } : {}) };
}
