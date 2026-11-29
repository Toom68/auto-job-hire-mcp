import type { BrowserContext } from "playwright";
import type { Mode, Profile } from "../types.js";
import type { Session } from "./session.js";

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

function specialUrl(url: string): boolean {
  return /^(?:data|blob|about):/i.test(url);
}

export const APPROVAL_TTL_MS = 30 * 60 * 1000;

function decodedVariants(body: string): string[] {
  const out = [body];
  let cur = body;
  for (let i = 0; i < 3; i++) {
    let next = cur.replace(/\+/g, " ");
    try {
      next = decodeURIComponent(next);
    } catch {}
    if (next === cur) break;
    out.push(next);
    cur = next;
  }
  return out;
}

/** Strings that identify the applicant: profile contact details plus free-text values the AI typed into forms. */
function secretsFor(profile: Profile | null, filled: unknown[] = []): { texts: string[]; digits?: string } {
  const texts = new Set<string>();
  if (profile?.email?.trim()) texts.add(profile.email.trim().toLowerCase());
  if (profile?.lastName && profile.lastName.trim().length >= 3) texts.add(profile.lastName.trim().toLowerCase());
  if (profile?.address && profile.address.trim().length >= 6) texts.add(profile.address.trim().toLowerCase());
  for (const v of filled) {
    if (typeof v === "string" && v.trim().length >= 6 && /[a-z]/i.test(v) && v !== "resume") texts.add(v.trim().toLowerCase());
  }
  const digits = profile?.phone?.replace(/\D/g, "");
  return { texts: [...texts], digits: digits && digits.length >= 8 ? digits.slice(-8) : undefined };
}

function containsSecret(raw: string, secrets: { texts: string[]; digits?: string }): boolean {
  const variants = decodedVariants(raw);
  const lower = variants.map((v) => v.toLowerCase());
  if (secrets.texts.some((t) => lower.some((v) => v.includes(t)))) return true;
  return Boolean(secrets.digits && variants.some((v) => v.replace(/\D/g, "").includes(secrets.digits!)));
}

export function isPiiBearing(
  method: string,
  contentType: string | undefined,
  body: string | null,
  profile: Profile | null,
  url?: string,
  filledValues?: unknown[],
): boolean {
  if (url) {
    try {
      if (containsSecret(new URL(url).search, secretsFor(profile))) return true;
    } catch {}
  }
  const secrets = secretsFor(profile, filledValues);
  const m = method.toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return false;
  if (contentType?.toLowerCase().includes("multipart/")) return true;
  return Boolean(body && containsSecret(body, secrets));
}

/** True if the session holds a live approval covering requests to `origin`. */
export function approvalCovers(session: Session, origin: string | undefined, mode: Mode, sandboxOrigin?: string): boolean {
  const a = session.approval;
  if (!a || !origin || Date.now() - a.at > APPROVAL_TTL_MS) return false;
  const allowed = new Set([a.origin, ...(a.allowedOrigins ?? [])]);
  return allowed.has(origin) && (mode === "live" || (sandboxOrigin !== undefined && origin === sandboxOrigin));
}

function websocketOrigin(url: string): string | undefined {
  try {
    const u = new URL(url);
    const protocol = u.protocol === "wss:" ? "https:" : "http:";
    return `${protocol}//${u.host}`;
  } catch {
    return undefined;
  }
}

export async function installGuard(
  context: BrowserContext,
  session: Session,
  opts: { mode: Mode; getProfile: () => Profile | null; sandboxOrigin?: string },
): Promise<void> {
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = request.url();
    const origin = originOf(url);

    if (opts.mode === "sandbox" && !specialUrl(url) && origin !== opts.sandboxOrigin) {
      await route.abort();
      return;
    }

    const headers = request.headers();
    const pii = isPiiBearing(request.method(), headers["content-type"], request.postData(), opts.getProfile(), url, Object.values(session.values));
    if (pii && !approvalCovers(session, origin, opts.mode, opts.sandboxOrigin)) {
      session.blockedRequests.push({ url, method: request.method(), at: Date.now() });
      await route.abort();
      return;
    }
    await route.continue();
  });

  await context.routeWebSocket(/.*/, (ws) => {
    const origin = websocketOrigin(ws.url());
    if (opts.mode === "sandbox" && (opts.sandboxOrigin === undefined || origin !== opts.sandboxOrigin)) {
      void ws.close();
      return;
    }
    if (isPiiBearing("GET", undefined, null, opts.getProfile(), ws.url(), Object.values(session.values)) && !approvalCovers(session, origin, opts.mode, opts.sandboxOrigin)) {
      session.blockedRequests.push({ url: ws.url(), method: "WEBSOCKET", at: Date.now() });
      void ws.close();
      return;
    }
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      const body = typeof message === "string" ? message : message.toString("utf8");
      if (!approvalCovers(session, origin, opts.mode, opts.sandboxOrigin) && isPiiBearing("POST", undefined, body, opts.getProfile(), undefined, Object.values(session.values))) {
        session.blockedRequests.push({ url: ws.url(), method: "WEBSOCKET", at: Date.now() });
        return;
      }
      server.send(message);
    });
  });
}
