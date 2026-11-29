import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resetConfig } from "./config.js";

const TEST_PROFILE = {
  firstName: "Test",
  lastName: "Applicant",
  email: "test@example.com",
  phone: "0400 000 000",
  city: "Springfield North",
  availability: "weeknights and weekends",
  over18: true,
  hasTransport: true,
};

const EXPECTED_TOOLS = [
  "status",
  "profile_get",
  "profile_save",
  "resume_import",
  "jobs_search",
  "application_open",
  "application_scan",
  "application_fill",
  "application_click",
  "application_review",
  "application_approval_status",
  "application_submit",
  "application_close",
  "applications_history",
  "copy_check",
  "sandbox_start",
  "sandbox_submissions",
];

interface ToolContent {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

interface ToolResult {
  content?: ToolContent[];
  isError?: boolean;
}

interface ParsedField {
  id: string;
  type: string;
  required: boolean;
  label: string;
}

interface SandboxSubmission {
  jobId: string;
  at: string;
  fields: Record<string, string | string[]>;
  files: { field: string; filename: string; size: number }[];
}

let home: string;
let client: Client;
let sandboxUrl: string;
let serverStderr = "";

async function callTool(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  return (await client.callTool({ name, arguments: args })) as unknown as ToolResult;
}

function textOf(result: ToolResult): string {
  return (result.content ?? [])
    .filter((item) => item.type === "text")
    .map((item) => item.text ?? "")
    .join("\n");
}

function parseFields(snapshot: string): ParsedField[] {
  const fields: ParsedField[] = [];
  const re = /^((?:fr\d+-)?f\d+) \[([a-z]+)(\*?)\] (.+)$/gm;
  for (const match of snapshot.matchAll(re)) {
    let label = match[4]!.split("  {section:")[0]!;
    label = label.split(' = "')[0]!;
    label = label.split(" options: ")[0]!;
    label = label.replace(/ \(max \d+ chars\)$/, "");
    fields.push({ id: match[1]!, type: match[2]!, required: match[3] === "*", label });
  }
  return fields;
}

function fieldByLabel(fields: ParsedField[], label: string): ParsedField {
  const field = fields.find((item) => item.label === label);
  if (!field) throw new Error(`Field "${label}" not found. Saw: ${fields.map((item) => item.label).join(", ")}`);
  return field;
}

function valuesFromSnapshot(snapshot: string, entries: [string, string | boolean | string[]][]) {
  const fields = parseFields(snapshot);
  return entries.map(([label, value]) => ({ fieldId: fieldByLabel(fields, label).id, value }));
}

function sessionIdFrom(output: string): string {
  const id = /^session: (s\d+)$/m.exec(output)?.[1];
  if (!id) throw new Error(`No session id in output:\n${output}`);
  return id;
}

async function fill(session: string, snapshot: string, entries: [string, string | boolean | string[]][]) {
  const values = valuesFromSnapshot(snapshot, entries);
  const result = await callTool("application_fill", { session, values });
  const output = textOf(result);
  expect(result.isError).not.toBe(true);
  expect(output).toContain(`Filled ${values.length}/${values.length} fields.`);
  return output;
}

async function openAndApply(jobUrl: string): Promise<{ session: string; snapshot: string }> {
  const opened = await callTool("application_open", { urls: [jobUrl] });
  const openedText = textOf(opened);
  expect(opened.isError).not.toBe(true);
  const session = sessionIdFrom(openedText);
  const clicked = await callTool("application_click", { session, text: "Apply now" });
  const snapshot = textOf(clicked);
  expect(clicked.isError).not.toBe(true);
  expect(snapshot).toContain("/apply/");
  return { session, snapshot };
}

function expectApprovedReview(result: ToolResult) {
  const output = textOf(result);
  expect(result.isError).not.toBe(true);
  expect(output).toContain("state: approved (via test-auto)");
  expect(output).toContain("Destination: http://127.0.0.1:");
  expect(result.content?.some((item) => item.type === "image" && item.mimeType === "image/png" && (item.data?.length ?? 0) > 100)).toBe(true);
}

async function reviewAndSubmit(session: string) {
  const review = await callTool("application_review", { session });
  expectApprovedReview(review);
  const submitted = await callTool("application_submit", { session });
  const output = textOf(submitted);
  expect(submitted.isError).not.toBe(true);
  expect(output).toContain("Submitted.");
  expect(output).toMatch(/application has been received/i);
  return output;
}

async function getSubmissions(): Promise<SandboxSubmission[]> {
  const result = await callTool("sandbox_submissions");
  return JSON.parse(textOf(result)) as SandboxSubmission[];
}

async function submissionFor(jobId: string): Promise<SandboxSubmission> {
  const submission = (await getSubmissions()).find((item) => item.jobId === jobId);
  expect(submission, `sandbox submission for ${jobId}`).toBeTruthy();
  return submission!;
}

async function closeSession(session: string) {
  const closed = await callTool("application_close", { session });
  expect(closed.isError).not.toBe(true);
}

beforeAll(async () => {
  if (!fs.existsSync(path.join(process.cwd(), "dist", "index.js"))) {
    execSync("npm run build", { cwd: process.cwd(), stdio: "inherit" });
  }
  home = fs.mkdtempSync(os.tmpdir() + "/ajh-");
  process.env.JOBHIRE_HOME = home;
  resetConfig();

  const resumePath = path.join(home, "fake-resume.txt");
  fs.writeFileSync(
    resumePath,
    "Test Applicant\ntest@example.com\n0400 000 000\nSpringfield North\n\nFake resume for automated sandbox testing only.\n",
  );

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(process.cwd(), "dist", "index.js")],
    env: {
      ...(process.env as Record<string, string>),
      JOBHIRE_MODE: "sandbox",
      JOBHIRE_HOME: home,
      JOBHIRE_APPROVAL: "test-auto",
      JOBHIRE_NO_OPEN: "1",
      JOBHIRE_HEADLESS: "1",
    },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (chunk) => {
    serverStderr += String(chunk);
  });
  client = new Client({ name: "mcp-e2e-test", version: "0.1.0" });
  await client.connect(transport);
}, 120_000);

afterAll(async () => {
  try {
    if (client) await callTool("application_close", { all: true });
  } catch {}
  if (client) await client.close().catch(() => {});
  if (home) fs.rmSync(home, { recursive: true, force: true });
  delete process.env.JOBHIRE_HOME;
  resetConfig();
}, 120_000);

describe("MCP server stdio end-to-end", () => {
  it("exposes every documented tool and the apply_to_jobs prompt", async () => {
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual([...EXPECTED_TOOLS].sort());

    const prompts = await client.listPrompts();
    expect(prompts.prompts.map((prompt) => prompt.name)).toContain("apply_to_jobs");
    const prompt = await client.getPrompt({ name: "apply_to_jobs", arguments: { what: "retail or fast food", where: "Springfield North" } });
    expect(prompt.messages.length).toBeGreaterThan(0);
    const first = prompt.messages[0]!.content;
    expect(first.type).toBe("text");
    if (first.type === "text") {
      expect(first.text).toContain("retail or fast food");
      expect(first.text).toContain("Start with status");
      expect(first.text).toContain("application_submit");
    }
  }, 120_000);

  it("starts in sandbox mode, imports a fake resume, and merges it into the saved profile", async () => {
    const status = await callTool("status");
    const statusJson = JSON.parse(textOf(status)) as { mode: string; sandboxUrl: string | null; profile: string };
    expect(statusJson.mode).toBe("sandbox");
    expect(statusJson.sandboxUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(statusJson.profile).toContain("none");
    sandboxUrl = statusJson.sandboxUrl!;

    const emptyProfile = await callTool("profile_get");
    expect(textOf(emptyProfile)).toMatch(/No profile yet/i);

    const imported = await callTool("resume_import", { path: path.join(home, "fake-resume.txt") });
    expect(imported.isError).not.toBe(true);
    expect(textOf(imported)).toContain("It will be attached to the profile on the next profile_save");
    expect(textOf(imported)).toContain("Test Applicant");

    const saved = await callTool("profile_save", { profile: TEST_PROFILE });
    expect(saved.isError).not.toBe(true);
    expect(textOf(saved)).toContain("Saved profile for Test Applicant");

    const profileResult = await callTool("profile_get", { includeResumeText: true });
    const profile = JSON.parse(textOf(profileResult)) as Record<string, unknown>;
    expect(profile).toMatchObject({
      firstName: "Test",
      lastName: "Applicant",
      email: "test@example.com",
      phone: "0400 000 000",
      city: "Springfield North",
    });
    expect(String(profile.resumePath)).toBe(path.join(home, "documents", "fake-resume.txt"));
    expect(String(profile.resumeText)).toContain("automated sandbox testing");
  }, 120_000);

  it("finds sandbox jobs and opens three job sessions in one parallel call", async () => {
    const crewSearch = await callTool("jobs_search", { query: "crew", location: "Springfield North" });
    const crewText = textOf(crewSearch);
    expect(crewText).toContain("Sources: sandbox");
    expect(crewText).toContain("Crew Member – Burger Barn");
    expect(crewText).toContain(`${sandboxUrl}/jobs/burger-barn-crew`);

    const allSearch = await callTool("jobs_search", { query: "", limit: 10 });
    const urls = [...textOf(allSearch).matchAll(/^   (http:\/\/127\.0\.0\.1:\d+\/jobs\/\S+)$/gm)].map((match) => match[1]!);
    expect(urls.length).toBeGreaterThanOrEqual(6);

    const opened = await callTool("application_open", { urls: urls.slice(0, 3) });
    const output = textOf(opened);
    const sessions = [...output.matchAll(/^session: (s\d+)$/gm)].map((match) => match[1]!);
    expect(sessions).toHaveLength(3);
    expect(new Set(sessions).size).toBe(3);
    for (const url of urls.slice(0, 3)) expect(output).toContain(`url: ${url}`);

    const status = await callTool("status");
    const statusJson = JSON.parse(textOf(status)) as { sessions: { id: string }[] };
    expect(statusJson.sessions).toHaveLength(3);
    await callTool("application_close", { all: true });
  }, 120_000);

  it("submits the simple single-page variant and enforces approval safety rails", async () => {
    const { session, snapshot } = await openAndApply(`${sandboxUrl}/jobs/burger-barn-crew`);
    expect(snapshot).toContain("First name");

    const refusedClick = await callTool("application_click", { session, text: "Submit application" });
    expect(refusedClick.isError).toBe(true);
    expect(textOf(refusedClick)).toMatch(/final submit/i);

    const prematureSubmit = await callTool("application_submit", { session });
    expect(prematureSubmit.isError).toBe(true);
    expect(textOf(prematureSubmit)).toMatch(/No approval/i);

    const firstAnswer = "I live nearby and I can work weekends.";
    await fill(session, snapshot, [
      ["First name", "Test"],
      ["Last name", "Applicant"],
      ["Email", "test@example.com"],
      ["Phone", "0400 000 000"],
      ["Availability", ["Mon", "Tue", "Sat"]],
      ["Why do you want to work here?", firstAnswer],
      ["Resume", "resume"],
      ["Are you 18 or over?", "Yes"],
    ]);

    const firstReview = await callTool("application_review", { session });
    expectApprovedReview(firstReview);

    const changedAnswer = "I live nearby and I can work weeknights.";
    const whyId = fieldByLabel(parseFields(snapshot), "Why do you want to work here?").id;
    await fill(session, snapshot, [["Why do you want to work here?", changedAnswer]]);
    const changedSubmit = await callTool("application_submit", { session });
    expect(changedSubmit.isError).toBe(true);
    expect(textOf(changedSubmit)).toMatch(/No approval|changed after approval|review again/i);
    expect(whyId).toBeTruthy();

    await reviewAndSubmit(session);

    const submission = await submissionFor("burger-barn-crew");
    expect(submission.fields).toMatchObject({
      firstName: "Test",
      lastName: "Applicant",
      email: "test@example.com",
      phone: "0400 000 000",
      whyWorkHere: changedAnswer,
      over18: "Yes",
    });
    expect(submission.fields.availability).toEqual(["Mon", "Tue", "Sat"]);
    expect(submission.files).toEqual([expect.objectContaining({ field: "resume", filename: "fake-resume.txt" })]);

    const secondReview = await callTool("application_review", { session });
    expectApprovedReview(secondReview);
    const secondSubmit = await callTool("application_submit", { session });
    expect(secondSubmit.isError).toBe(true);
    expect(textOf(secondSubmit)).toMatch(/Already applied/i);

    await closeSession(session);
  }, 120_000);

  it("submits the multi-step variant after clicking Next", async () => {
    const { session, snapshot } = await openAndApply(`${sandboxUrl}/jobs/kmartish-retail`);
    expect(snapshot).toContain("Step 1 of 2");
    await fill(session, snapshot, [
      ["Full name", "Test Applicant"],
      ["Email", "test@example.com"],
      ["Mobile", "0400 000 000"],
      ["Suburb", "Springfield North"],
    ]);

    const next = await callTool("application_click", { session, text: "Next" });
    const stepTwo = textOf(next);
    expect(next.isError).not.toBe(true);
    expect(stepTwo).toContain("Step 2 of 2");

    const experience = "I've helped in a school canteen and I'm reliable.";
    await fill(session, stepTwo, [
      ["How did you hear about us?", "Friend"],
      ["Tell us about any previous work experience", experience],
      ["Do you have your own transport?", "Yes"],
    ]);
    await reviewAndSubmit(session);

    const submission = await submissionFor("kmartish-retail");
    expect(submission.fields).toMatchObject({
      fullName: "Test Applicant",
      email: "test@example.com",
      mobile: "0400 000 000",
      suburb: "Springfield North",
      hearAbout: "Friend",
      experience,
      transport: "Yes",
    });
    await closeSession(session);
  }, 120_000);

  it("submits the iframe ATS variant including the resume upload", async () => {
    const { session, snapshot } = await openAndApply(`${sandboxUrl}/jobs/bean-there-barista`);
    expect(snapshot).toMatch(/fr\d+-f\d+ \[text\*\] Name/);
    const note = "I live nearby and can do early shifts.";
    await fill(session, snapshot, [
      ["Name", "Test Applicant"],
      ["Email", "test@example.com"],
      ["Phone", "0400 000 000"],
      ["Preferred shifts", ["Weekdays", "Weekends"]],
      ["Anything else we should know?", note],
      ["CV", "resume"],
    ]);
    await reviewAndSubmit(session);

    const submission = await submissionFor("bean-there-barista");
    expect(submission.fields).toMatchObject({
      name: "Test Applicant",
      email: "test@example.com",
      phone: "0400 000 000",
      anythingElse: note,
    });
    expect(submission.fields.preferredShifts).toEqual(["Weekdays", "Weekends"]);
    expect(submission.files).toEqual([expect.objectContaining({ field: "cv", filename: "fake-resume.txt" })]);
    await closeSession(session);
  }, 120_000);

  it("submits the aria/placeholder variant with hidden file input and consent checkbox", async () => {
    const { session, snapshot } = await openAndApply(`${sandboxUrl}/jobs/boxco-picker`);
    expect(snapshot).toContain("Upload resume");
    expect(snapshot).toContain("privacy policy");
    const about = "I live close by and can start straight away.";
    await fill(session, snapshot, [
      ["Full name", "Test Applicant"],
      ["Email address", "test@example.com"],
      ["Phone number", "0400 000 000"],
      ["Tell us why you want this job", about],
      ["Upload resume", "resume"],
      ["I agree to the privacy policy and consent to a background check", true],
    ]);

    const review = await callTool("application_review", { session });
    expectApprovedReview(review);
    expect(textOf(review)).toContain("[CONSENT] I agree to the privacy policy");
    const submitted = await callTool("application_submit", { session });
    expect(submitted.isError).not.toBe(true);
    expect(textOf(submitted)).toContain("Submitted.");

    const submission = await submissionFor("boxco-picker");
    expect(submission.fields).toMatchObject({
      fullName: "Test Applicant",
      email: "test@example.com",
      phone: "0400 000 000",
      aboutYou: about,
      consent: "agree",
    });
    expect(submission.files).toEqual([expect.objectContaining({ field: "resume", filename: "fake-resume.txt" })]);
    await closeSession(session);
  }, 120_000);

  it("surfaces the captcha warning on the captcha variant", async () => {
    const { session, snapshot } = await openAndApply(`${sandboxUrl}/jobs/sizzle-kitchen-hand`);
    expect(snapshot).toMatch(/captcha detected/i);
    expect(snapshot).toContain("Why do you want to work in a kitchen?");
    await closeSession(session);
  }, 120_000);

  it("blocks a non-sandbox origin and records submitted applications in history", async () => {
    const blocked = await callTool("application_open", { urls: ["https://example.com"] });
    const blockedText = textOf(blocked);
    expect(blockedText).toMatch(/ERROR:/);
    expect(blockedText).toMatch(/ERR_FAILED|blocked|aborted/i);
    expect(blockedText).not.toMatch(/^session:/m);

    const history = await callTool("applications_history", { limit: 20 });
    const historyText = textOf(history);
    expect((historyText.match(/SUBMITTED/g) ?? [])).toHaveLength(4);
    expect(historyText).toContain("Apply - Crew Member – Burger Barn");
    expect(historyText).toContain("Apply - Retail Assistant – Kmartish");
    expect(historyText).toContain("Apply - Barista – Bean There");
    expect(historyText).toContain("Apply - Warehouse Picker – BoxCo");
    expect(serverStderr).toContain("mode: sandbox");
  }, 120_000);

  it("flags ChatGPT-sounding copy and accepts a plain short answer", async () => {
    const robotic = await callTool("copy_check", {
      text: "I am writing to express my passionate interest in this dynamic, fast-paced environment. Furthermore, I am confident that I can leverage my strong communication skills and proven track record to exceed expectations.",
      fieldLabel: "Why do you want this job?",
    });
    const roboticReport = JSON.parse(textOf(robotic)) as { aiScore: number; verdict: string; issues: unknown[] };
    expect(roboticReport.verdict).toBe("revise");
    expect(roboticReport.aiScore).toBeGreaterThanOrEqual(35);
    expect(roboticReport.issues.length).toBeGreaterThan(0);

    const plain = await callTool("copy_check", {
      text: "I live nearby and can work weekends. I'm reliable and happy to learn.",
      fieldLabel: "Why do you want this job?",
    });
    const plainReport = JSON.parse(textOf(plain)) as { aiScore: number; verdict: string };
    expect(plainReport.verdict).toBe("good");
    expect(plainReport.aiScore).toBeLessThan(35);
  }, 120_000);
});
