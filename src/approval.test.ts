import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfig } from "./config.js";

const mocks = vi.hoisted(() => ({
  payloadHash: vi.fn((session: any) => JSON.stringify(session.values ?? {})),
}));

vi.mock("./browser/submit.js", () => ({ payloadHash: mocks.payloadHash }));

import {
  approvalState,
  approvalUrlForTests,
  requestApproval,
  waitForApproval,
  type ReviewSummary,
} from "./approval.js";

function makeSession(values: Record<string, unknown> = { f1: "Test Applicant" }): any {
  return {
    id: "session-1",
    page: null,
    context: null,
    createdAt: Date.now(),
    values,
    fieldLabels: { f1: "Name" },
    attachments: [],
    blockedRequests: [],
  };
}

function makeSummary(overrides: Partial<ReviewSummary> = {}): ReviewSummary {
  return {
    url: "https://example.com/apply",
    origin: "https://example.com",
    title: "Test application",
    fields: [
      { label: "Name", value: "Test Applicant", consent: false },
      { label: "I consent", value: "yes", consent: true },
    ],
    attachments: [{ name: "resume.pdf", sha256: "a".repeat(64) }],
    missingRequired: [],
    warnings: [],
    ...overrides,
  };
}

function png(): Buffer {
  return Buffer.from("fake png bytes");
}

async function postDecision(approvalId: string, decision: "approve" | "reject") {
  const url = new URL(approvalUrlForTests(approvalId));
  const secret = url.searchParams.get("k")!;
  return fetch(`${url.origin}/approve/${approvalId}/decision`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ k: secret, decision }),
  });
}

describe("approval", () => {
  beforeEach(() => {
    process.env.JOBHIRE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ajh-"));
    process.env.JOBHIRE_MODE = "sandbox";
    process.env.JOBHIRE_NO_OPEN = "1";
    delete process.env.JOBHIRE_APPROVAL;
    resetConfig();
  });

  afterEach(() => {
    delete process.env.JOBHIRE_HOME;
    delete process.env.JOBHIRE_MODE;
    delete process.env.JOBHIRE_NO_OPEN;
    delete process.env.JOBHIRE_APPROVAL;
    resetConfig();
  });

  it("auto-approves in sandbox mode with JOBHIRE_APPROVAL=test-auto", async () => {
    process.env.JOBHIRE_APPROVAL = "test-auto";
    resetConfig();
    const session = makeSession();

    const result = await requestApproval({ session, summary: makeSummary(), screenshotPng: png() });

    expect(result).toMatchObject({ state: "approved", via: "test-auto" });
    expect(session.approval).toMatchObject({
      payloadHash: JSON.stringify(session.values),
      origin: "https://example.com",
      usedForSubmit: false,
    });
    expect(typeof session.approval.at).toBe("number");
    expect(approvalState(result.approvalId)).toBe("approved");
  });

  it("ignores test-auto in dry-run mode and falls back to browser approval", async () => {
    process.env.JOBHIRE_MODE = "dry-run";
    process.env.JOBHIRE_APPROVAL = "test-auto";
    process.env.JOBHIRE_NO_OPEN = "1";
    resetConfig();

    const result = await requestApproval({ session: makeSession(), summary: makeSummary(), screenshotPng: png() });

    expect(result).toMatchObject({ state: "pending", via: "browser" });
    expect(result.message).toBe("Asked the user to approve in their browser. Tell them to check the approval page, then call application_approval_status.");
    expect(result.message).not.toContain("http");
    expect(approvalState(result.approvalId)).toBe("pending");
  });

  it("approves through elicitation and renders the summary as plain text", async () => {
    const session = makeSession();
    let message = "";

    const result = await requestApproval({
      session,
      summary: makeSummary(),
      screenshotPng: png(),
      elicit: async (msg) => {
        message = msg;
        return "accept";
      },
    });

    expect(result).toMatchObject({ state: "approved", via: "elicitation" });
    expect(message).toContain("Destination: https://example.com");
    expect(message).toContain("Name: Test Applicant");
    expect(message).toContain("[CONSENT] I consent: yes");
    expect(message).toContain(`resume.pdf (sha256: ${"a".repeat(64)})`);
    expect(message.endsWith("Approve sending this application?")).toBe(true);
    expect(session.approval).toMatchObject({ origin: "https://example.com", usedForSubmit: false });
  });

  it("rejects through elicitation when the user declines", async () => {
    const session = makeSession();

    const result = await requestApproval({
      session,
      summary: makeSummary(),
      screenshotPng: png(),
      elicit: async () => "decline",
    });

    expect(result).toMatchObject({ state: "rejected", via: "elicitation" });
    expect(session.approval).toBeUndefined();
    expect(approvalState(result.approvalId)).toBe("rejected");
  });

  it("falls back to browser approval when elicitation is unsupported", async () => {
    const result = await requestApproval({
      session: makeSession(),
      summary: makeSummary(),
      screenshotPng: png(),
      elicit: async () => "unsupported",
    });

    expect(result).toMatchObject({ state: "pending", via: "browser" });
    expect(approvalState(result.approvalId)).toBe("pending");
  });

  it("serves an escaped approval page and browser approval sets session.approval", async () => {
    const session = makeSession();
    const injected = '<script>alert("x")</script>';
    const summary = makeSummary({
      fields: [{ label: "Answer", value: injected, consent: false }],
      missingRequired: ["Required answer"],
      warnings: ["Captcha detected"],
    });

    const result = await requestApproval({ session, summary, screenshotPng: png() });
    expect(result.via).toBe("browser");
    const url = new URL(approvalUrlForTests(result.approvalId));
    const wrongUrl = new URL(url);
    wrongUrl.searchParams.set("k", "wrong-secret");

    const wrongSecretResponse = await fetch(wrongUrl);
    expect(wrongSecretResponse.status).toBe(403);

    const pageResponse = await fetch(url);
    expect(pageResponse.status).toBe(200);
    const html = await pageResponse.text();
    expect(html).toContain("Approve job application?");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).not.toContain(injected);
    expect(html).toContain("Required answer");
    expect(html).toContain("Captcha detected");

    const decisionResponse = await postDecision(result.approvalId, "approve");
    expect(decisionResponse.status).toBe(200);
    expect(await decisionResponse.text()).toContain("Approved - you can close this tab");
    expect(session.approval).toMatchObject({
      payloadHash: JSON.stringify(session.values),
      origin: "https://example.com",
      usedForSubmit: false,
    });
    expect(approvalState(result.approvalId)).toBe("approved");
    await expect(waitForApproval(result.approvalId, 1000)).resolves.toBe("approved");
  });

  it("rejects browser approval if the payload changes after review", async () => {
    const session = makeSession({ f1: "before" });
    const result = await requestApproval({ session, summary: makeSummary(), screenshotPng: png() });
    session.values.f1 = "after";

    const decisionResponse = await postDecision(result.approvalId, "approve");

    expect(decisionResponse.status).toBe(200);
    expect(await decisionResponse.text()).toContain("Application changed after review");
    expect(session.approval).toBeUndefined();
    expect(approvalState(result.approvalId)).toBe("rejected");
    await expect(waitForApproval(result.approvalId, 1000)).resolves.toBe("rejected");
  });
});
