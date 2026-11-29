import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { getConfig } from "./config.js";
import type { Session } from "./browser/session.js";
import { payloadHash } from "./browser/submit.js";

export interface ReviewSummary {
  url: string;
  origin: string;
  allowedOrigins: string[];
  title: string;
  fields: { label: string; value: string; consent: boolean }[];
  attachments: { name: string; sha256: string }[];
  missingRequired: string[];
  warnings: string[];
}

type ApprovalState = "approved" | "rejected" | "pending";
export type ApprovalStatus = ApprovalState | "expired";

interface ApprovalRequest {
  id: string;
  secret: string;
  session: Session;
  payloadHash: string;
  origin: string;
  summary: ReviewSummary;
  screenshotPng: Buffer;
  state: ApprovalState;
  createdAt: number;
  message?: string;
}

const EXPIRES_AFTER_MS = 30 * 60 * 1000;
const approvals = new Map<string, ApprovalRequest>();
let approvalServer: ReturnType<typeof createServer> | undefined;
let serverPromise: Promise<number> | undefined;

function expired(request: ApprovalRequest): boolean {
  return Date.now() - request.createdAt >= EXPIRES_AFTER_MS;
}

function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]!);
}

function elicitationMessage(summary: ReviewSummary, origin: string): string {
  const lines = [
    `Destination: ${origin}`,
    ...(summary.allowedOrigins?.filter((o) => o !== origin).length ? [`Also sends to: ${summary.allowedOrigins.filter((o) => o !== origin).join(", ")}`] : []),
    `Title: ${summary.title}`,
    "",
    "Fields:",
    ...summary.fields.map((field) => `${field.consent ? "[CONSENT] " : ""}${field.label}: ${field.value}`),
    "",
    "Attachments:",
    ...(summary.attachments.length
      ? summary.attachments.map((attachment) => `- ${attachment.name} (sha256: ${attachment.sha256})`)
      : ["- none"]),
  ];
  if (summary.missingRequired.length) {
    lines.push("", "Missing required:", ...summary.missingRequired.map((item) => `- ${item}`));
  }
  if (summary.warnings.length) {
    lines.push("", "Warnings:", ...summary.warnings.map((item) => `- ${item}`));
  }
  lines.push("", "Approve sending this application?");
  return lines.join("\n");
}

function otherOrigins(request: ApprovalRequest): string[] {
  return (request.summary.allowedOrigins ?? []).filter((o) => o !== request.origin);
}

function prune(): void {
  for (const [id, request] of approvals) if (Date.now() - request.createdAt > 2 * EXPIRES_AFTER_MS) approvals.delete(id);
}

export function forgetSession(session: Session): void {
  for (const [id, request] of approvals) if (request.session === session) approvals.delete(id);
}

function approveNow(request: ApprovalRequest): boolean {
  if (request.state !== "pending" || expired(request)) return false;
  if (payloadHash(request.session) !== request.payloadHash) {
    request.state = "rejected";
    request.message = "Application changed after review";
    return false;
  }
  request.state = "approved";
  request.session.approval = {
    payloadHash: request.payloadHash,
    origin: request.origin,
    allowedOrigins: [...new Set([request.origin, ...(request.summary.allowedOrigins ?? [])])],
    at: Date.now(),
    usedForSubmit: false,
  };
  return true;
}

export async function requestApproval(input: {
  session: Session;
  summary: ReviewSummary;
  screenshotPng: Buffer;
  elicit?: (msg: string) => Promise<"accept" | "decline" | "unsupported">;
}): Promise<{
  approvalId: string;
  state: ApprovalState;
  via: "elicitation" | "browser" | "test-auto";
  message: string;
}> {
  prune();
  for (const other of approvals.values()) if (other.session === input.session && other.state === "pending") other.state = "rejected";
  const id = randomBytes(4).toString("hex");
  const request: ApprovalRequest = {
    id,
    secret: randomBytes(16).toString("hex"),
    session: input.session,
    payloadHash: payloadHash(input.session),
    origin: new URL(input.summary.url).origin,
    summary: input.summary,
    screenshotPng: input.screenshotPng,
    state: "pending",
    createdAt: Date.now(),
  };
  approvals.set(id, request);

  if (getConfig().mode === "sandbox" && process.env.JOBHIRE_APPROVAL === "test-auto") {
    approveNow(request);
    return {
      approvalId: id,
      state: request.state,
      via: "test-auto",
      message: request.state === "approved" ? "Approved automatically in sandbox test mode." : request.message!,
    };
  }

  if (input.elicit) {
    const result = await input.elicit(elicitationMessage(input.summary, request.origin));
    if (result === "accept") {
      approveNow(request);
      return {
        approvalId: id,
        state: request.state,
        via: "elicitation",
        message: request.state === "approved" ? "Approved by the user via elicitation." : request.message!,
      };
    }
    if (result === "decline") {
      request.state = "rejected";
      request.message = "Rejected by the user via elicitation.";
      return { approvalId: id, state: "rejected", via: "elicitation", message: request.message };
    }
  }

  const port = await ensureServer();
  const url = `http://127.0.0.1:${port}/approve/${id}?k=${request.secret}`;
  openApprovalPage(url);
  return {
    approvalId: id,
    state: "pending",
    via: "browser",
    message: "Asked the user to approve in their browser. Tell them to check the approval page, then call application_approval_status.",
  };
}

export function approvalState(approvalId: string): ApprovalStatus {
  const request = approvals.get(approvalId);
  if (!request) throw new Error("Unknown approval");
  return expired(request) ? "expired" : request.state;
}

export async function waitForApproval(approvalId: string, timeoutMs: number): Promise<ApprovalStatus> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = approvalState(approvalId);
    if (state !== "pending" || Date.now() >= deadline) return state;
    await new Promise((resolve) => setTimeout(resolve, Math.min(500, deadline - Date.now())));
  }
}

/** Test-only helper: exposes the one-time secret URL so tests can act as the human. Never return this to the AI. */
export function approvalUrlForTests(approvalId: string): string {
  const request = approvals.get(approvalId);
  const address = approvalServer?.address();
  if (!request) throw new Error("Unknown approval");
  if (!address || typeof address === "string") throw new Error("Approval server is not running");
  return `http://127.0.0.1:${address.port}/approve/${approvalId}?k=${request.secret}`;
}

function ensureServer(): Promise<number> {
  if (!serverPromise) {
    serverPromise = new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        handleRequest(req, res).catch(() => sendHtml(res, 500, simplePage("Error", "Internal error")));
      });
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.unref();
        approvalServer = server;
        const address = server.address();
        if (!address || typeof address === "string") reject(new Error("Approval server did not bind"));
        else resolve(address.port);
      });
    });
  }
  return serverPromise;
}

function openApprovalPage(url: string): void {
  if (process.env.JOBHIRE_NO_OPEN === "1") return;
  const [command, args] = process.platform === "darwin"
    ? ["open", [url]]
    : process.platform === "win32"
      ? ["cmd", ["/c", "start", url]]
      : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {}
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const match = /^\/approve\/([0-9a-f]{8})(\/decision)?$/.exec(url.pathname);
  if (!match) return sendHtml(res, 404, simplePage("Not found", "Not found"));
  const [, id, decisionPath] = match;
  const request = approvals.get(id!);
  if (!request) return sendHtml(res, 404, simplePage("Not found", "Not found"));

  if (decisionPath) {
    if (req.method !== "POST") return sendHtml(res, 405, simplePage("Method not allowed", "Method not allowed"));
    return handleDecision(req, res, request);
  }
  if (req.method !== "GET") return sendHtml(res, 405, simplePage("Method not allowed", "Method not allowed"));
  if (url.searchParams.get("k") !== request.secret) return sendHtml(res, 403, simplePage("Forbidden", "Forbidden"));
  if (expired(request)) return sendHtml(res, 410, simplePage("Expired", "This approval request has expired"));
  return sendHtml(res, 200, renderApprovalPage(request));
}

async function handleDecision(req: IncomingMessage, res: ServerResponse, request: ApprovalRequest): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const body = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  if (body.get("k") !== request.secret) return sendHtml(res, 403, simplePage("Forbidden", "Forbidden"));
  if (expired(request)) return sendHtml(res, 410, simplePage("Expired", "This approval request has expired"));

  const decision = body.get("decision");
  if (decision !== "approve" && decision !== "reject") {
    return sendHtml(res, 400, simplePage("Bad request", "Missing or invalid decision"));
  }

  if (request.state !== "pending") {
    return sendHtml(res, 409, simplePage("Already decided", `This request was already ${request.state}.`));
  }
  if (decision === "approve" && approveNow(request)) {
    return sendHtml(res, 200, simplePage("Approved - you can close this tab", "Approved - you can close this tab"));
  }
  if (decision === "reject") {
    request.state = "rejected";
    request.message = "Rejected by the user.";
    if (request.session.approval?.payloadHash === request.payloadHash) delete request.session.approval;
  }
  const detail = request.message === "Application changed after review" ? ` ${request.message}.` : "";
  return sendHtml(res, 200, simplePage("Rejected", `Rejected.${detail}`));
}

function renderApprovalPage(request: ApprovalRequest): string {
  const { summary } = request;
  const fieldRows = summary.fields.map((field) => `
    <tr${field.consent ? ' class="consent"' : ""}>
      <th scope="row">${escapeHtml(field.label)}</th>
      <td>${escapeHtml(field.value)}</td>
    </tr>`).join("");
  const attachments = summary.attachments.length
    ? `<ul>${summary.attachments.map((attachment) =>
        `<li>${escapeHtml(attachment.name)} <code>sha256: ${escapeHtml(attachment.sha256.slice(0, 16))}…</code></li>`).join("")}</ul>`
    : "<p>None</p>";
  const redList = (heading: string, items: string[]) => items.length
    ? `<section class="problem"><h2>${heading}</h2><ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Approve job application?</title>
<style>
  body { margin: 0; background: #f6f7f9; color: #17202a; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  main { box-sizing: border-box; max-width: 880px; margin: 0 auto; padding: 32px 20px 48px; }
  h1 { font-size: 2.4rem; margin: 0 0 20px; }
  section, .card { background: white; border: 1px solid #d9dee5; border-radius: 10px; margin: 16px 0; padding: 16px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border-top: 1px solid #e5e9ef; padding: 9px 8px; text-align: left; vertical-align: top; }
  th { width: 34%; }
  tr.consent th, tr.consent td { background: #fff4a3; }
  .note { color: #534b00; }
  .problem { border-color: #d43d3d; color: #a40000; }
  img { display: block; max-width: 100%; border: 1px solid #c8cdd4; border-radius: 6px; }
  .actions { display: flex; gap: 14px; margin-top: 22px; }
  button { border: 0; border-radius: 7px; cursor: pointer; font-size: 1.05rem; font-weight: 700; padding: 13px 24px; }
  .approve { background: #087f3f; color: white; }
  .reject { background: #b42323; color: white; }
</style>
</head>
<body>
<main>
  <h1>Approve job application?</h1>
  <div class="card">
    <p><strong>Destination:</strong> ${escapeHtml(request.origin)}</p>
    ${otherOrigins(request).length ? `<p><strong>Also sends to:</strong> ${otherOrigins(request).map(escapeHtml).join(", ")}</p>` : ""}
    <p><strong>Page:</strong> ${escapeHtml(summary.title)}</p>
  </div>
  <section>
    <h2>Fields</h2>
    <table>${fieldRows}</table>
    <p class="note">Yellow rows are consent or declaration answers. Only approve if they reflect your explicit choice.</p>
  </section>
  <section>
    <h2>Attachments</h2>
    ${attachments}
  </section>
  ${redList("Missing required fields", summary.missingRequired)}
  ${redList("Warnings", summary.warnings)}
  <section>
    <h2>Screenshot</h2>
    <img src="data:image/png;base64,${request.screenshotPng.toString("base64")}" alt="Screenshot of the application">
  </section>
  <div class="actions">
    <form method="post" action="/approve/${request.id}/decision">
      <input type="hidden" name="k" value="${escapeHtml(request.secret)}">
      <input type="hidden" name="decision" value="approve">
      <button class="approve" type="submit">Approve</button>
    </form>
    <form method="post" action="/approve/${request.id}/decision">
      <input type="hidden" name="k" value="${escapeHtml(request.secret)}">
      <input type="hidden" name="decision" value="reject">
      <button class="reject" type="submit">Reject</button>
    </form>
  </div>
</main>
</body>
</html>`;
}

function simplePage(heading: string, text: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(heading)}</title><style>body{font-family:system-ui,sans-serif;margin:3rem}</style></head><body><h1>${escapeHtml(heading)}</h1><p>${escapeHtml(text)}</p></body></html>`;
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(html);
}
