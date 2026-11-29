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

function decodedVariants(body: string): string[] {
  const plusAsSpace = body.replace(/\+/g, " ");
  try {
    return [body, decodeURIComponent(plusAsSpace)];
  } catch {
    return [body, plusAsSpace];
  }
}

function urlCarriesPii(url: string, profile: Profile | null): boolean {
  if (!profile) return false;
  let query = "";
  try {
    query = new URL(url).search;
  } catch {
    return false;
  }
  if (!query) return false;
  const variants = decodedVariants(query);
  const email = profile.email.trim().toLowerCase();
  if (email && variants.some((v) => v.toLowerCase().includes(email))) return true;
  const digits = profile.phone.replace(/\D/g, "");
  return digits.length >= 8 && variants.some((v) => v.replace(/\D/g, "").includes(digits.slice(-8)));
}

export function isPiiBearing(method: string, contentType: string | undefined, body: string | null, profile: Profile | null, url?: string): boolean {
  if (url && urlCarriesPii(url, profile)) return true;
  const m = method.toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return false;
  if (contentType?.toLowerCase().includes("multipart/")) return true;
  if (!body || !profile) return false;

  const variants = decodedVariants(body);
  const lower = variants.map((v) => v.toLowerCase());
  const email = profile.email.trim().toLowerCase();
  if (email && lower.some((v) => v.includes(email))) return true;

  const lastName = profile.lastName.trim().toLowerCase();
  if (lastName.length >= 3 && lower.some((v) => v.includes(lastName))) return true;

  const profileDigits = profile.phone.replace(/\D/g, "");
  if (profileDigits.length >= 8) {
    const wanted = profileDigits.slice(-8);
    if (variants.some((v) => v.replace(/\D/g, "").includes(wanted))) return true;
  }
  return false;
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
    const pii = isPiiBearing(request.method(), headers["content-type"], request.postData(), opts.getProfile(), url);
    if (pii) {
      const approved = Boolean(
        session.approval &&
          origin === session.approval.origin &&
          (opts.mode === "live" || (opts.sandboxOrigin !== undefined && origin === opts.sandboxOrigin)),
      );
      if (!approved) {
        session.blockedRequests.push({ url, method: request.method(), at: Date.now() });
        await route.abort();
        return;
      }
    }
    await route.continue();
  });

  await context.routeWebSocket(/.*/, (ws) => {
    const origin = websocketOrigin(ws.url());
    if (opts.mode === "sandbox" && (opts.sandboxOrigin === undefined || origin !== opts.sandboxOrigin)) {
      void ws.close();
      return;
    }
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      const body = typeof message === "string" ? message : message.toString("utf8");
      const allowed = session.approval && origin === session.approval.origin && (opts.mode === "live" || origin === opts.sandboxOrigin);
      if (!allowed && isPiiBearing("POST", undefined, body, opts.getProfile())) {
        session.blockedRequests.push({ url: ws.url(), method: "WEBSOCKET", at: Date.now() });
        return;
      }
      server.send(message);
    });
  });
}
