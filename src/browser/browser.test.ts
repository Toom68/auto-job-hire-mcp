import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfig } from "../config.js";
import { documentsDir, loadProfile, saveProfile } from "../store.js";
import type { FormField, Profile } from "../types.js";
import { BrowserManager, type Session } from "./session.js";
import { scanPage } from "./scan.js";
import { clickAction, fillFields } from "./fill.js";
import { payloadHash, submitApplication } from "./submit.js";
import { APPROVAL_TTL_MS, approvalCovers, isPiiBearing } from "./guard.js";

type Posted = { path: string; method: string; contentType: string; body: string };

const posts: Posted[] = [];
const secondPosts: Posted[] = [];
let server: Server;
let secondServer: Server;
let base = "";
let secondBase = "";
let origin = "";
let home = "";
let profile: Profile;

const page = (body: string) => `<!doctype html><html><head><title>Test apply</title></head><body>${body}</body></html>`;

const labelForm = page(`
  <h1>Crew application</h1>
  <form method="post" action="/submit" enctype="multipart/form-data">
    <label for="firstName">First name</label>
    <input id="firstName" name="firstName" required>
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required>
    <label for="phone">Phone</label>
    <input id="phone" name="phone" type="tel">
    <label for="hours">Hours per week</label>
    <input id="hours" name="hours" type="number">
    <label for="startDate">Date available</label>
    <input id="startDate" name="startDate" type="date">
    <fieldset>
      <legend>Are you 18 or over?</legend>
      <input type="radio" id="over-yes" name="over18" value="yes" required><label for="over-yes">Yes</label>
      <input type="radio" id="over-no" name="over18" value="no"><label for="over-no">No</label>
    </fieldset>
    <fieldset>
      <legend>Availability</legend>
      <label><input type="checkbox" name="days" value="mon"> Monday</label>
      <label><input type="checkbox" name="days" value="tue"> Tuesday</label>
      <label><input type="checkbox" name="days" value="wed"> Wednesday</label>
    </fieldset>
    <label for="weekends">Can work weekends</label>
    <input id="weekends" name="weekends" type="checkbox">
    <label for="hear">How did you hear about us?</label>
    <select id="hear" name="hear" required>
      <option value="">Choose one</option>
      <option value="friend">A friend</option>
      <option value="walked-past">Walked past</option>
    </select>
    <label for="times">Preferred times</label>
    <select id="times" name="times" multiple>
      <option>Mornings</option>
      <option>Afternoons</option>
      <option>Evenings</option>
    </select>
    <label for="why">Why do you want this job?</label>
    <textarea id="why" name="why" maxlength="300" required></textarea>
    <label for="resume">Resume</label>
    <input id="resume" name="resume" type="file" style="display:none">
    <button type="submit">Submit application</button>
  </form>`);

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (req.method === "POST" && url.pathname === "/submit") {
    const body = await readBody(req);
    posts.push({ path: url.pathname, method: req.method, contentType: String(req.headers["content-type"] ?? ""), body: body.toString("utf8") });
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page("<h1>Thanks Test, your application has been received</h1>"));
    return;
  }
  if (url.pathname === "/label") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(labelForm);
    return;
  }
  if (url.pathname === "/iframe") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(`<h1>ATS application</h1><iframe src="/embed" style="width:700px;height:500px"></iframe>`));
    return;
  }
  if (url.pathname === "/embed") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(`
      <form method="post" action="/submit">
        <label for="suburb">Embedded suburb</label><input id="suburb" name="suburb">
        <label for="embeddedEmail">Embedded email</label><input id="embeddedEmail" name="email" type="email">
      </form>`));
    return;
  }
  if (url.pathname === "/combo") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(`
      <input id="suburbCombo" name="suburb" role="combobox" aria-autocomplete="list" aria-label="Suburb autocomplete">
      <div id="comboResults" hidden>
        <div role="option" tabindex="-1">Springfield North</div>
        <div role="option" tabindex="-1">Springfield South</div>
      </div>
      <script>
        const combo = document.getElementById("suburbCombo");
        const results = document.getElementById("comboResults");
        combo.addEventListener("input", () => { results.hidden = combo.value.length === 0; });
        results.addEventListener("click", (event) => {
          const option = event.target.closest("[role=option]");
          if (option) { combo.value = option.textContent.trim(); results.hidden = true; }
        });
      </script>`));
    return;
  }
  if (url.pathname === "/blank") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page("<h1>Blank</h1>"));
    return;
  }
  if (url.pathname === "/idsteps") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(`
      <form id="stepForm">
        <label for="stepOneName">Step one name</label><input id="stepOneName" name="stepOneName">
        <button type="button" id="replaceStep">Replace step</button>
      </form>
      <script>
        document.getElementById("replaceStep").addEventListener("click", () => {
          document.getElementById("stepForm").innerHTML = '<label for="stepTwoEmail">Step two email</label><input id="stepTwoEmail" name="email" type="email"><label for="stepTwoPhone">Step two phone</label><input id="stepTwoPhone" name="phone" type="tel">';
        });
      </script>`));
    return;
  }
  if (url.pathname === "/navone") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(`
      <form>
        <label for="pageOneName">Page one name</label><input id="pageOneName" name="pageOneName">
      </form>
      <a href="/navtwo">Go to page two</a>`));
    return;
  }
  if (url.pathname === "/navtwo") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(`
      <form>
        <label for="pageTwoEmail">Page two email</label><input id="pageTwoEmail" name="email" type="email">
        <label for="pageTwoPhone">Page two phone</label><input id="pageTwoPhone" name="phone" type="tel">
      </form>`));
    return;
  }
  if (url.pathname === "/buttons") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(`
      <form method="post" action="/submit">
        <label for="buttonFormName">Button form name</label><input id="buttonFormName" name="name">
        <button type="submit" id="nextButton">Next</button>
        <button type="submit">Send</button>
        <button type="submit">Submit application</button>
      </form>
      <div id="nextState">not-clicked</div>
      <script>
        document.getElementById("nextButton").addEventListener("click", (event) => {
          event.preventDefault();
          document.getElementById("nextState").textContent = "next-clicked";
        });
      </script>`));
    return;
  }
  if (url.pathname === "/cross") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(`
      <form method="post" action="${secondBase}/submit">
        <label for="crossEmail">Cross origin email</label><input id="crossEmail" name="email" type="email">
        <button type="submit">Submit application</button>
      </form>`));
    return;
  }
  if (url.pathname === "/aria") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page(`
      <input name="applicant" aria-label="Applicant name">
      <input name="city" placeholder="Suburb or city">
      <input name="secret" type="hidden" value="skip me">
      <div class="g-recaptcha">fake captcha</div>`));
    return;
  }
  res.writeHead(404, { "content-type": "text/plain" });
  res.end("not found");
}

async function handleSecond(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (req.method === "POST" && url.pathname === "/submit") {
    const body = await readBody(req);
    secondPosts.push({ path: url.pathname, method: req.method, contentType: String(req.headers["content-type"] ?? ""), body: body.toString("utf8") });
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page("<h1>Thanks Test, your application has been received</h1>"));
    return;
  }
  res.writeHead(404, { "content-type": "text/plain" });
  res.end("not found");
}

const manager = new BrowserManager({ getProfile: loadProfile, sandboxOrigin: () => origin });

function fieldByLabel(fields: FormField[], label: string): FormField {
  const field = fields.find((f) => f.label === label);
  expect(field, `field ${label}`).toBeTruthy();
  return field!;
}

async function fillLabelForm(session: Session) {
  const snap = await scanPage(session);
  const id = (label: string) => fieldByLabel(snap.fields, label).id;
  return fillFields(
    session,
    [
      { fieldId: id("First name"), value: "Test" },
      { fieldId: id("Email"), value: profile.email },
      { fieldId: id("Phone"), value: profile.phone },
      { fieldId: id("Hours per week"), value: "20" },
      { fieldId: id("Date available"), value: "2026-01-05" },
      { fieldId: id("Are you 18 or over?"), value: "Yes" },
      { fieldId: id("Availability"), value: ["Monday", "Wednesday"] },
      { fieldId: id("Can work weekends"), value: true },
      { fieldId: id("How did you hear about us?"), value: "friend" },
      { fieldId: id("Preferred times"), value: ["Mornings", "Evenings"] },
      { fieldId: id("Why do you want this job?"), value: "I live nearby and can work weekends." },
      { fieldId: id("Resume"), value: "resume" },
    ],
    profile,
  );
}

beforeAll(async () => {
  server = createServer((req, res) => {
    handle(req, res).catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  secondServer = createServer((req, res) => {
    handleSecond(req, res).catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  await Promise.all([
    new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)),
    new Promise<void>((resolve) => secondServer.listen(0, "127.0.0.1", resolve)),
  ]);
  const address = server.address() as AddressInfo;
  const secondAddress = secondServer.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
  secondBase = `http://127.0.0.1:${secondAddress.port}`;
  origin = base;
});

beforeEach(() => {
  home = fs.mkdtempSync(os.tmpdir() + "/ajh-");
  process.env.JOBHIRE_HOME = home;
  process.env.JOBHIRE_MODE = "sandbox";
  delete process.env.JOBHIRE_HEADLESS;
  resetConfig();
  posts.length = 0;
  secondPosts.length = 0;
  const resumePath = path.join(documentsDir(), "resume.txt");
  fs.writeFileSync(resumePath, "Test Applicant\nFake resume content for tests.\n");
  profile = saveProfile({
    firstName: "Test",
    lastName: "Applicant",
    email: "test@example.com",
    phone: "0400 000 000",
    resumePath,
  });
});

afterEach(async () => {
  for (const open of manager.list()) await manager.close(open.id);
  fs.rmSync(home, { recursive: true, force: true });
  delete process.env.JOBHIRE_HOME;
  delete process.env.JOBHIRE_MODE;
  delete process.env.JOBHIRE_MAX_SESSIONS;
  resetConfig();
});

afterAll(async () => {
  await manager.closeAll();
  await Promise.all([
    new Promise<void>((resolve) => server.close(() => resolve())),
    new Promise<void>((resolve) => secondServer.close(() => resolve())),
  ]);
});

describe("PII detection", () => {
  it("detects encoded profile details, phone digits and multipart bodies", () => {
    expect(isPiiBearing("POST", "application/x-www-form-urlencoded", "email=test%40example.com", profile)).toBe(true);
    expect(isPiiBearing("POST", "text/plain", "name=Test+Applicant", profile)).toBe(true);
    expect(isPiiBearing("POST", "text/plain", "contact 0400-000-000", profile)).toBe(true);
    expect(isPiiBearing("POST", "multipart/form-data; boundary=x", null, null)).toBe(true);
    expect(isPiiBearing("GET", "application/x-www-form-urlencoded", "email=test%40example.com", profile)).toBe(false);
    expect(isPiiBearing("POST", "application/json", '{"note":"nothing personal"}', profile)).toBe(false);
  });

  it("detects double-url-encoded emails in POST bodies", () => {
    const doubleEncoded = `email=${encodeURIComponent(encodeURIComponent(profile.email))}`;
    expect(isPiiBearing("POST", "application/x-www-form-urlencoded", doubleEncoded, profile)).toBe(true);
  });

  it("detects filled free-text values in POST bodies but not ordinary GET queries", () => {
    const answer = "I live nearby and can start this weekend";
    const encoded = encodeURIComponent(answer);
    expect(isPiiBearing("POST", "application/x-www-form-urlencoded", `answer=${encoded}`, profile, undefined, [answer])).toBe(true);
    expect(isPiiBearing("GET", undefined, null, profile, `${base}/autocomplete?q=${encoded}`, [answer])).toBe(false);
    expect(isPiiBearing("GET", undefined, null, profile, `${base}/autocomplete?q=${encodeURIComponent(profile.email)}`, [answer])).toBe(true);
  });

  it("approvalCovers respects allowed origins, sandbox boundaries and the approval TTL", () => {
    const session = {
      id: "approval-unit",
      page: null,
      context: null,
      createdAt: Date.now(),
      values: {},
      fieldLabels: {},
      attachments: [],
      blockedRequests: [],
      approval: {
        payloadHash: "hash",
        origin,
        allowedOrigins: [secondBase],
        at: Date.now(),
        usedForSubmit: false,
      },
    } as unknown as Session;

    const fixedNow = 1_800_000_000_000;
    const spy = vi.spyOn(Date, "now").mockReturnValue(fixedNow);
    try {
      session.approval!.at = fixedNow;
      expect(approvalCovers(session, secondBase, "sandbox", secondBase)).toBe(true);
      expect(approvalCovers(session, secondBase, "sandbox", origin)).toBe(false);
      expect(approvalCovers(session, "http://127.0.0.1:1", "sandbox", secondBase)).toBe(false);
      session.approval!.allowedOrigins = [];
      expect(approvalCovers(session, secondBase, "sandbox", secondBase)).toBe(false);
      expect(approvalCovers(session, origin, "sandbox", origin)).toBe(true);
      session.approval!.allowedOrigins = [secondBase];
      session.approval!.at = fixedNow - APPROVAL_TTL_MS;
      expect(approvalCovers(session, secondBase, "sandbox", secondBase)).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("browser sessions", () => {
  it("refuses to open file URLs", async () => {
    await expect(manager.open("file:///etc/hosts")).rejects.toThrow("Only http(s) URLs can be opened");
  });

  it("reserves session slots during parallel opens and launches one chromium", async () => {
    process.env.JOBHIRE_MAX_SESSIONS = "2";
    resetConfig();
    const limited = new BrowserManager({ getProfile: loadProfile, sandboxOrigin: () => origin });
    try {
      const opened = await Promise.allSettled(Array.from({ length: 4 }, () => limited.open(`${base}/blank`)));
      const fulfilled = opened.filter((result): result is PromiseFulfilledResult<Session> => result.status === "fulfilled");
      const rejected = opened.filter((result): result is PromiseRejectedResult => result.status === "rejected");

      expect(fulfilled).toHaveLength(2);
      expect(rejected).toHaveLength(2);
      for (const result of rejected) expect(result.reason.message).toContain("Maximum sessions open");
      const browsers = new Set(fulfilled.map((result) => result.value.context.browser()));
      expect(browsers.size).toBe(1);
    } finally {
      await limited.closeAll();
    }
  }, 60_000);
});

describe("browser scanning", () => {
  it("finds labelled fields with types, options, actions, iframe fields and warnings", async () => {
    const session = await manager.open(`${base}/label`);
    const snap = await scanPage(session);

    expect(fieldByLabel(snap.fields, "First name")).toMatchObject({ type: "text", required: true });
    expect(fieldByLabel(snap.fields, "Email").type).toBe("email");
    expect(fieldByLabel(snap.fields, "Phone").type).toBe("tel");
    expect(fieldByLabel(snap.fields, "Hours per week").type).toBe("number");
    expect(fieldByLabel(snap.fields, "Date available").type).toBe("date");
    expect(fieldByLabel(snap.fields, "Are you 18 or over?")).toMatchObject({ type: "radio", options: ["Yes", "No"] });
    expect(fieldByLabel(snap.fields, "Availability")).toMatchObject({ type: "checkbox", options: ["Monday", "Tuesday", "Wednesday"] });
    expect(fieldByLabel(snap.fields, "Can work weekends")).toMatchObject({ type: "checkbox", value: false });
    expect(fieldByLabel(snap.fields, "How did you hear about us?")).toMatchObject({ type: "select", required: true });
    expect(fieldByLabel(snap.fields, "How did you hear about us?").options).toContain("A friend");
    expect(fieldByLabel(snap.fields, "Why do you want this job?")).toMatchObject({ type: "textarea", maxLength: 300 });
    expect(fieldByLabel(snap.fields, "Resume").type).toBe("file");
    expect(snap.missingRequired).toEqual(expect.arrayContaining(["First name", "Email", "Are you 18 or over?", "How did you hear about us?", "Why do you want this job?"]));
    expect(snap.actions.find((a) => a.text === "Submit application")?.submitsApplication).toBe(true);

    const framed = await manager.open(`${base}/iframe`);
    const frameSnap = await scanPage(framed);
    expect(frameSnap.fields.some((f) => f.id.startsWith("fr1-") && f.label === "Embedded suburb")).toBe(true);
    expect(frameSnap.fields.some((f) => f.id.startsWith("fr1-") && f.label === "Embedded email")).toBe(true);

    const aria = await manager.open(`${base}/aria`);
    const ariaSnap = await scanPage(aria);
    expect(ariaSnap.fields.map((f) => f.label)).toEqual(expect.arrayContaining(["Applicant name", "Suburb or city"]));
    expect(ariaSnap.fields.some((f) => f.name === "secret")).toBe(false);
    expect(ariaSnap.warnings.some((w) => /captcha/i.test(w))).toBe(true);
  }, 60_000);

  it("keeps ids stable on rescan and unique when a wizard replaces the DOM", async () => {
    const session = await manager.open(`${base}/idsteps`);
    const first = await scanPage(session);
    const firstIds = first.fields.map((field) => field.id);
    expect(firstIds.length).toBeGreaterThan(0);

    const repeat = await scanPage(session);
    expect(repeat.fields.map((field) => field.id)).toEqual(firstIds);

    const filled = await fillFields(session, [{ fieldId: firstIds[0]!, value: "Test Applicant" }], profile);
    expect(filled.results[0]?.ok).toBe(true);
    expect(await clickAction(session, "Replace step")).toEqual({ ok: true });

    const second = await scanPage(session);
    const secondIds = second.fields.map((field) => field.id);
    expect(secondIds.length).toBeGreaterThan(0);
    expect(new Set(secondIds).size).toBe(secondIds.length);
    expect(secondIds.filter((id) => firstIds.includes(id))).toEqual([]);
  }, 60_000);

  it("does not reuse filled field ids after a full page navigation", async () => {
    const session = await manager.open(`${base}/navone`);
    const first = await scanPage(session);
    const firstField = fieldByLabel(first.fields, "Page one name");
    const filled = await fillFields(session, [{ fieldId: firstField.id, value: "Test Applicant" }], profile);
    expect(filled.results[0]?.ok).toBe(true);
    expect(Object.keys(session.values)).toContain(firstField.id);

    expect(await clickAction(session, "Go to page two")).toEqual({ ok: true });
    const second = await scanPage(session);
    expect(second.url).toContain("/navtwo");
    const secondIds = second.fields.map((field) => field.id);
    expect(secondIds.length).toBeGreaterThan(0);
    expect(new Set(secondIds).size).toBe(secondIds.length);
    expect(secondIds.filter((id) => Object.keys(session.values).includes(id))).toEqual([]);
  }, 60_000);
});

describe("browser filling", () => {
  it("fills text-like fields, selects, radios, checkbox groups, single checkboxes and resume uploads", async () => {
    const session = await manager.open(`${base}/label`);
    const { results } = await fillLabelForm(session);
    expect(results.every((r) => r.ok)).toBe(true);

    const snap = await scanPage(session);
    expect(fieldByLabel(snap.fields, "First name").value).toBe("Test");
    expect(fieldByLabel(snap.fields, "Email").value).toBe("test@example.com");
    expect(fieldByLabel(snap.fields, "Phone").value).toBe("0400 000 000");
    expect(fieldByLabel(snap.fields, "Hours per week").value).toBe("20");
    expect(fieldByLabel(snap.fields, "Date available").value).toBe("2026-01-05");
    expect(fieldByLabel(snap.fields, "Are you 18 or over?").value).toBe("Yes");
    expect(fieldByLabel(snap.fields, "Availability").value).toEqual(["Monday", "Wednesday"]);
    expect(fieldByLabel(snap.fields, "Can work weekends").value).toBe(true);
    expect(fieldByLabel(snap.fields, "How did you hear about us?").value).toBe("A friend");
    expect(fieldByLabel(snap.fields, "Preferred times").value).toEqual(["Mornings", "Evenings"]);
    expect(fieldByLabel(snap.fields, "Why do you want this job?").value).toBe("I live nearby and can work weekends.");
    expect(fieldByLabel(snap.fields, "Resume").value).toBe("resume.txt");
    expect(session.attachments).toHaveLength(1);
    expect(session.attachments[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
  }, 60_000);

  it("fills ARIA comboboxes by typing and choosing a visible option", async () => {
    const session = await manager.open(`${base}/combo`);
    const snap = await scanPage(session);
    const combo = fieldByLabel(snap.fields, "Suburb autocomplete");
    expect(combo).toMatchObject({ type: "text", options: [] });
    const { results } = await fillFields(session, [{ fieldId: combo.id, value: "spring" }], profile);
    expect(results[0]?.ok).toBe(true);
    expect(await session.page.locator("#suburbCombo").inputValue()).toBe("Springfield North");
  }, 60_000);

  it("refuses uploads outside JOBHIRE_HOME/documents", async () => {
    const session = await manager.open(`${base}/label`);
    const snap = await scanPage(session);
    const outside = path.join(home, "outside.txt");
    fs.writeFileSync(outside, "outside");
    const { results } = await fillFields(session, [{ fieldId: fieldByLabel(snap.fields, "Resume").id, value: outside }], profile);
    expect(results[0]).toMatchObject({ ok: false, error: "Uploads are limited to your imported resume / files in JOBHIRE_HOME/documents" });
  }, 60_000);

  it("refuses obvious final submit clicks", async () => {
    const session = await manager.open(`${base}/label`);
    await scanPage(session);
    expect(await clickAction(session, "Submit application")).toEqual({
      ok: false,
      error: "That looks like the final submit button. Use application_review then application_submit.",
    });
  }, 60_000);

  it("allows a submit-type Next button but refuses submit-type final buttons in a filled form", async () => {
    const session = await manager.open(`${base}/buttons`);
    const snap = await scanPage(session);
    const field = fieldByLabel(snap.fields, "Button form name");
    const filled = await fillFields(session, [{ fieldId: field.id, value: "Test Applicant" }], profile);
    expect(filled.results[0]?.ok).toBe(true);

    expect(await clickAction(session, "Next")).toEqual({ ok: true });
    expect(await session.page.locator("#nextState").textContent()).toBe("next-clicked");

    for (const text of ["Send", "Submit application"]) {
      expect(await clickAction(session, text)).toEqual({
        ok: false,
        error: "That looks like the final submit button. Use application_review then application_submit.",
      });
    }
  }, 60_000);

  it("clears session approval on every fill call", async () => {
    const session = await manager.open(`${base}/blank`);
    session.approval = { payloadHash: "hash", origin, at: Date.now(), usedForSubmit: false };

    await fillFields(session, [], profile);

    expect(session.approval).toBeUndefined();
  }, 60_000);
});

describe("browser network guard", () => {
  it("never reaches non-sandbox navigations in sandbox mode", async () => {
    await expect(manager.open("http://example.invalid/")).rejects.toThrow();
  }, 60_000);

  it("aborts unapproved PII-bearing posts and reports them in the next scan", async () => {
    const session = await manager.open(`${base}/label`);
    await scanPage(session);
    const before = posts.length;
    const outcome = await session.page.evaluate(async () => {
      try {
        await fetch("/submit", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: "email=test%40example.com",
        });
        return "sent";
      } catch {
        return "blocked";
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(outcome).toBe("blocked");
    expect(posts).toHaveLength(before);
    const snap = await scanPage(session);
    expect(snap.warnings.some((w) => w === `Blocked an attempt by the page to send your details to ${origin} - needs user approval (application_review)`)).toBe(true);
  }, 60_000);
});

describe("application submission", () => {
  it("refuses changed payloads, then submits exactly the approved payload", async () => {
    const session = await manager.open(`${base}/label`);
    const { results } = await fillLabelForm(session);
    expect(results.every((r) => r.ok)).toBe(true);

    session.approval = { payloadHash: payloadHash(session), origin, at: Date.now(), usedForSubmit: false };
    const nameId = Object.keys(session.values).find((id) => session.fieldLabels[id] === "First name")!;
    const original = session.values[nameId];
    session.values[nameId] = "Changed after approval";
    const changed = await submitApplication(session);
    expect(changed).toMatchObject({ status: "refused", reason: "Values changed after approval - review again" });
    session.values[nameId] = original;

    const before = posts.length;
    const submitted = await submitApplication(session);
    expect(submitted.status).toBe("submitted");
    expect(submitted.confirmationText).toMatch(/application has been received/i);
    expect(posts.length).toBe(before + 1);
    expect(posts.at(-1)!.contentType).toContain("multipart/form-data");
    expect(posts.at(-1)!.body).toContain("test@example.com");
    expect(session.approval.usedForSubmit).toBe(true);
  }, 60_000);

  it("refuses a form post to an unapproved cross-origin destination without consuming approval", async () => {
    const session = await manager.open(`${base}/cross`);
    const snap = await scanPage(session);
    const email = fieldByLabel(snap.fields, "Cross origin email");
    const filled = await fillFields(session, [{ fieldId: email.id, value: profile.email }], profile);
    expect(filled.results[0]?.ok).toBe(true);
    session.approval = {
      payloadHash: payloadHash(session),
      origin,
      allowedOrigins: [origin],
      at: Date.now(),
      usedForSubmit: false,
    };

    const result = await submitApplication(session);

    expect(result.status).toBe("refused");
    expect(result.reason).toContain(secondBase);
    expect(result.reason).toMatch(/did not approve|blocked/i);
    expect(session.approval.usedForSubmit).toBe(false);
    expect(secondPosts).toHaveLength(0);
  }, 60_000);
});
