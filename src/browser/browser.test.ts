import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetConfig } from "../config.js";
import { documentsDir, loadProfile, saveProfile } from "../store.js";
import type { FormField, Profile } from "../types.js";
import { BrowserManager, type Session } from "./session.js";
import { scanPage } from "./scan.js";
import { clickAction, fillFields } from "./fill.js";
import { payloadHash, submitApplication } from "./submit.js";
import { isPiiBearing } from "./guard.js";

type Posted = { path: string; method: string; contentType: string; body: string };

const posts: Posted[] = [];
let server: Server;
let base = "";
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
  origin = base;
});

beforeEach(() => {
  home = fs.mkdtempSync(os.tmpdir() + "/ajh-");
  process.env.JOBHIRE_HOME = home;
  process.env.JOBHIRE_MODE = "sandbox";
  delete process.env.JOBHIRE_HEADLESS;
  resetConfig();
  posts.length = 0;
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
  resetConfig();
});

afterAll(async () => {
  await manager.closeAll();
  await new Promise<void>((resolve) => server.close(() => resolve()));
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
});
