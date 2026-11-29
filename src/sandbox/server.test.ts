import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetConfig } from "../config.js";
import { getSandboxSubmissions, getSandboxUrl, startSandbox } from "./server.js";

process.env.JOBHIRE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ajh-"));
resetConfig();

let sandbox: Awaited<ReturnType<typeof startSandbox>>;
let base: string;

beforeAll(async () => {
  sandbox = await startSandbox(0);
  base = sandbox.url;
});

beforeEach(async () => {
  await fetch(`${base}/api/reset`, { method: "POST" });
});

afterAll(async () => {
  await sandbox.close();
});

describe("sandbox job board", () => {
  it("is idempotent and exposes its URL", async () => {
    const again = await startSandbox(0);
    expect(again.url).toBe(base);
    expect(getSandboxUrl()).toBe(base);
  });

  it("lists at least six fictional jobs with sandbox listing shape", async () => {
    const res = await fetch(`${base}/api/jobs`);
    expect(res.status).toBe(200);
    const jobs = await res.json();
    expect(jobs.length).toBeGreaterThanOrEqual(6);
    for (const job of jobs) {
      expect(job.source).toBe("sandbox");
      expect(job.id).toMatch(/^sandbox-/);
      expect(job.url).toMatch(new RegExp(`^${base}/jobs/`));
      expect(job.location).toBeTruthy();
      expect(job.snippet).toBeTruthy();
    }
  });

  it("filters jobs case-insensitively by query and location", async () => {
    const barista = await fetch(`${base}/api/jobs?q=BARISTA`).then((res) => res.json());
    expect(barista).toHaveLength(1);
    expect(barista[0].title).toContain("Barista");

    const springfield = await fetch(`${base}/api/jobs?location=springfield`).then((res) => res.json());
    expect(springfield.length).toBe(2);
    expect(springfield.every((job: { location: string }) => job.location.toLowerCase().includes("springfield"))).toBe(true);

    const combined = await fetch(`${base}/api/jobs?q=crew&location=springfield%20north`).then((res) => res.json());
    expect(combined).toHaveLength(1);
    expect(combined[0].company).toBe("Burger Barn");
  });

  it("serves the board, job pages and every application form", async () => {
    const board = await fetch(`${base}/`).then((res) => res.text());
    expect(board).toContain("SANDBOX - fake jobs for testing auto-job-hire-mcp. Nothing here is real.");
    expect(board).toContain("Crew Member");

    const jobs = await fetch(`${base}/api/jobs`).then((res) => res.json());
    for (const listing of jobs) {
      const jobRes = await fetch(listing.url);
      expect(jobRes.status).toBe(200);
      expect(await jobRes.text()).toContain("Apply now");

      const id = listing.id.replace("sandbox-", "");
      const applyRes = await fetch(`${base}/apply/${id}`);
      expect(applyRes.status).toBe(200);
      const html = await applyRes.text();
      expect(applyRes.headers.get("content-type")).toContain("text/html");
      expect(html).toContain("SANDBOX - fake jobs for testing auto-job-hire-mcp. Nothing here is real.");
      const frameSrc = /<iframe[^>]+src="([^"]+)"/.exec(html)?.[1];
      if (frameSrc) {
        const frameHtml = await fetch(`${base}${frameSrc}`).then((res) => res.text());
        expect(frameHtml).toContain("<form");
      } else {
        expect(html).toContain("<form");
      }
    }
  });

  it("renders the simple labelled form variant", async () => {
    const html = await fetch(`${base}/apply/burger-barn-crew`).then((res) => res.text());
    expect(html).toContain('<label for="firstName">First name</label>');
    expect(html).toContain('name="availability" value="Mon"');
    expect(html).toContain('name="availability" value="Sun"');
    expect(html).toContain("Why do you want to work here?");
    expect(html).toContain('maxlength="500"');
    expect(html).toContain('type="file" name="resume" accept=".pdf,.doc,.docx,.txt"');
    expect(html).toContain("<legend>Are you 18 or over?</legend>");
    expect(html).toContain("Submit application");
  });

  it("renders the multi-step form variant", async () => {
    const html = await fetch(`${base}/apply/kmartish-retail`).then((res) => res.text());
    expect(html).toContain('id="step1"');
    expect(html).toContain('id="step2" hidden');
    expect(html).toContain('<button type="button" id="nextStep">Next</button>');
    expect(html).toContain("How did you hear about us?");
    for (const option of ["Indeed", "Seek", "Friend", "Walked past", "Other"]) expect(html).toContain(`<option>${option}</option>`);
    expect(html).toContain("Tell us about any previous work experience");
    expect(html).toContain("Do you have your own transport?");
    expect(html).toContain('id="backStep">Back</button>');
  });

  it("renders the iframe ATS form variant", async () => {
    const parent = await fetch(`${base}/apply/bean-there-barista`).then((res) => res.text());
    expect(parent).toContain("Apply via HireHub ATS");
    expect(parent).toContain('<iframe src="/embed/apply/bean-there-barista" class="ats-frame"');

    const embeddedRes = await fetch(`${base}/embed/apply/bean-there-barista`);
    expect(embeddedRes.status).toBe(200);
    const embedded = await embeddedRes.text();
    expect(embedded).toContain('action="/apply/bean-there-barista"');
    expect(embedded).toContain("Preferred shifts");
    expect(embedded).toContain('name="preferredShifts" value="Weekends"');
    expect(embedded).toContain("Anything else we should know?");
    expect(embedded).toContain('type="file" name="cv"');
    expect(embedded).toContain("Send application");
  });

  it("renders the aria-only form variant without label elements", async () => {
    const html = await fetch(`${base}/apply/boxco-picker`).then((res) => res.text());
    expect(html).not.toContain("<label");
    expect(html).toContain('placeholder="Full name"');
    expect(html).toContain('aria-label="Email address"');
    expect(html).toContain("opacity:0;position:absolute");
    expect(html).toContain("Upload resume");
    expect(html).toContain('aria-label="I agree to the privacy policy and consent to a background check"');
    expect(html).toContain('name="consent" value="agree"');
  });

  it("renders the fake captcha variant", async () => {
    const html = await fetch(`${base}/apply/sizzle-kitchen-hand`).then((res) => res.text());
    expect(html).toContain('class="g-recaptcha" data-sitekey="fake"');
    expect(html).toContain("I'm not a robot");
    expect(html).toContain("Submit application");
  });
});

describe("sandbox submissions", () => {
  it("accepts urlencoded posts and stores repeated fields as arrays", async () => {
    const body = new URLSearchParams();
    body.append("firstName", "Test");
    body.append("lastName", "Applicant");
    body.append("email", "test@example.com");
    body.append("phone", "0400 000 000");
    body.append("availability", "Mon");
    body.append("availability", "Sat");
    body.append("over18", "Yes");

    const res = await fetch(`${base}/apply/burger-barn-crew`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Thanks Test, your application has been received");

    const submissions = getSandboxSubmissions();
    expect(submissions).toHaveLength(1);
    expect(submissions[0].jobId).toBe("burger-barn-crew");
    expect(submissions[0].fields.firstName).toBe("Test");
    expect(submissions[0].fields.email).toBe("test@example.com");
    expect(submissions[0].fields.availability).toEqual(["Mon", "Sat"]);
    expect(submissions[0].files).toEqual([]);
    expect(Number.isNaN(Date.parse(submissions[0].at))).toBe(false);
  });

  it("accepts multipart posts and records filenames and sizes only", async () => {
    const resumeText = "Test Applicant\nfake resume\n";
    const form = new FormData();
    form.append("firstName", "Test");
    form.append("lastName", "Applicant");
    form.append("email", "test@example.com");
    form.append("phone", "0400 000 000");
    form.append("availability", "Mon");
    form.append("availability", "Sun");
    form.append("whyWorkHere", "I live nearby and can work weekends.");
    form.append("over18", "Yes");
    form.append("resume", new Blob([resumeText], { type: "text/plain" }), "resume.txt");

    const res = await fetch(`${base}/apply/burger-barn-crew`, { method: "POST", body: form });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Thanks Test, your application has been received");

    const submissions = getSandboxSubmissions();
    expect(submissions).toHaveLength(1);
    expect(submissions[0].fields.availability).toEqual(["Mon", "Sun"]);
    expect(submissions[0].files).toEqual([{ field: "resume", filename: "resume.txt", size: Buffer.byteLength(resumeText) }]);
    expect(JSON.stringify(submissions[0])).not.toContain("fake resume");
  });

  it("exposes submissions through the API and clears them on reset", async () => {
    const form = new FormData();
    form.append("fullName", "Test Applicant");
    form.append("email", "test@example.com");
    form.append("phone", "0400 000 000");
    form.append("consent", "agree");
    form.append("resume", new Blob(["fake"], { type: "text/plain" }), "resume.txt");
    await fetch(`${base}/apply/boxco-picker`, { method: "POST", body: form });

    const apiSubmissions = await fetch(`${base}/api/submissions`).then((res) => res.json());
    expect(apiSubmissions).toHaveLength(1);
    expect(apiSubmissions[0].jobId).toBe("boxco-picker");

    const reset = await fetch(`${base}/api/reset`, { method: "POST" });
    expect(reset.status).toBe(200);
    expect(await fetch(`${base}/api/submissions`).then((res) => res.json())).toEqual([]);
    expect(getSandboxSubmissions()).toEqual([]);
  });

  it("returns 404 for unknown jobs", async () => {
    const apply = await fetch(`${base}/apply/not-a-real-job`);
    expect(apply.status).toBe(404);

    const post = await fetch(`${base}/apply/not-a-real-job`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "fullName=Test+Applicant",
    });
    expect(post.status).toBe(404);

    const job = await fetch(`${base}/jobs/not-a-real-job`);
    expect(job.status).toBe(404);
    expect(getSandboxSubmissions()).toEqual([]);
  });
});
