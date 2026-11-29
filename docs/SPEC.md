# auto-job-hire-mcp — design spec

An MCP server (stdio) that lets an AI assistant (Codex CLI, Devin CLI, Claude, etc.) search for jobs and
fill out online applications for the user. Target use: entry-level / casual jobs (fast food, retail,
hospitality, warehouse). The AI does the thinking (which jobs, what to write); this server provides the
eyes and hands (search, parse forms, type into boxes, click, upload resume) plus hard safety rails.

## Non-negotiable safety rules

1. **Nothing is ever submitted without explicit user approval.** `application_review` returns a summary +
   screenshot and an `approvalToken` (hash of session id + all current field values). `application_submit`
   requires that token AND `userConfirmed: true`. If any value changes after review the token is invalid.
2. **Modes** (`JOBHIRE_MODE` env):
   - `sandbox` — the browser may ONLY reach localhost/127.0.0.1. Every other request is aborted at the
     Playwright route level. Used for all testing.
   - `dry-run` (default) — real sites may be opened and filled, but submitting is refused (except on sandbox
     hosts). Lets the user rehearse safely.
   - `live` — submit allowed after approval.
3. Clicking anything that looks like it submits an application (`application_click`) is refused in every
   mode — the AI must go through `application_submit`. "Looks like submit" = a submit button of a form that
   has user-filled values, or text matching `/submit|send( my)? application|finish|complete( application)?|confirm/i`.
   ("Apply", "Apply now", "Next", "Continue" are navigation and allowed.)
4. Never invent facts. All answers must come from the stored profile or the user. Tool descriptions say so.
5. Personal data lives only in `JOBHIRE_HOME` (default `~/.jobhire`), never in the repo.

## Copy quality (the main failure mode)

Rejections from robotic copy are the worst case. So:
- `copy_check(text, context?)` scores text 0-100 for "sounds AI-generated" using heuristics (buzzwords like
  *passionate, thrilled, leverage, dynamic, synergy, fast-paced environment, delve, esteemed, I am writing
  to express*, em dashes, "Furthermore/Moreover/Additionally", rule-of-three lists, too many exclamation
  marks, overly long answers for the field, no contractions, perfect title-case, etc.). Returns issues +
  suggestions. Verdict `revise` if score >= 35.
- `application_fill` runs copy_check on every free-text answer longer than 8 words and returns warnings.
- The `apply_to_jobs` MCP prompt and tool descriptions carry writing guidance: plain, short, first person,
  contractions, specific (availability, lives nearby, reliable, prior experience), matches box size, no
  buzzwords, like a real 17-25 year old filling it in on their phone — but no slang or typos on purpose.

## Module layout & ownership

```
src/types.ts            shared types (DONE — do not change without telling the integrator)
src/config.ts           mode/home/headless config (DONE)
src/store.ts            JSON file helpers + profile store + application log
src/resume.ts           resume import: .pdf (unpdf), .docx (mammoth), .txt/.md
src/copycheck.ts        AI-tell detector -> CopyReport
src/search/index.ts     searchJobs(q) aggregates providers, dedupes by url/title+company
src/search/sandbox.ts   provider reading the local sandbox job board (only if sandbox running / mode sandbox)
src/search/adzuna.ts    Adzuna API (ADZUNA_APP_ID, ADZUNA_APP_KEY, ADZUNA_COUNTRY default "au")
src/search/jooble.ts    Jooble API (JOOBLE_API_KEY)
src/browser/session.ts  BrowserManager: one chromium, one context per session, sandbox network lockdown
src/browser/scan.ts     in-page scanner: fields, labels, actions, warnings (captcha/login)
src/browser/fill.ts     fill values into fields (text, select fuzzy, radio, checkbox, file)
src/browser/submit.ts   approval token, submit, confirmation detection
src/sandbox/server.ts   local fake job board + application forms (node:http, no deps)
src/sandbox/cli.ts      `npm run sandbox` starts it standalone
src/server.ts           MCP tool/prompt registration (integrator)
src/index.ts            stdio entry (integrator)
```

## Module contracts

### store.ts
```ts
export function readJson<T>(file: string, fallback: T): T
export function writeJson(file: string, data: unknown): void        // atomic (tmp + rename), mode 0o600
export function loadProfile(): Profile | null                       // JOBHIRE_HOME/profile.json
export function saveProfile(p: Partial<Profile>, merge = true): Profile  // validates firstName,lastName,email,phone present after merge
export function logApplication(r: ApplicationRecord): void          // append JSON line to JOBHIRE_HOME/applications.jsonl
export function listApplications(limit = 50): ApplicationRecord[]   // newest first
export function alreadyApplied(url: string): ApplicationRecord | undefined // status submitted, url normalised (no query/hash)
```

### resume.ts
```ts
export async function extractResumeText(filePath: string): Promise<string> // throws on unsupported ext / missing file
```

### copycheck.ts
```ts
export function checkCopy(text: string, opts?: { fieldLabel?: string; maxLength?: number }): CopyReport
export const WRITING_GUIDE: string   // the guidance text reused by prompts/tool descriptions
```

### search
```ts
export async function searchJobs(q: SearchQuery): Promise<{ jobs: JobListing[]; sources: { name: string; ok: boolean; count: number; error?: string }[] }>
export function listProviders(): { name: string; available: boolean; reason?: string }[]
```
Providers use global `fetch`. In `sandbox` mode ONLY the sandbox provider is used (no outbound HTTP at all).
The sandbox provider gets its base URL from `getSandboxUrl()` exported by `src/sandbox/server.ts`.

### sandbox/server.ts
```ts
export async function startSandbox(port = 0): Promise<{ url: string; close(): Promise<void> }>  // idempotent: returns existing
export function getSandboxUrl(): string | undefined
export function getSandboxSubmissions(): SandboxSubmission[]   // { jobId, at, fields: Record<string,string|string[]> }
```
Routes: `GET /` job board HTML; `GET /api/jobs?q=&location=` JSON `JobListing[]` (source "sandbox");
`GET /jobs/:id` job page with description + "Apply now" link; `GET /apply/:id` form; `POST /apply/:id`
(urlencoded or multipart) records submission, responds "Thanks <first name>, your application has been received";
`GET /api/submissions` JSON. At least 6 fake jobs (e.g. "Crew Member – Burger Barn", "Retail Assistant –
Kmartish", "Barista – Bean There", "Warehouse Picker – BoxCo", "Kitchen Hand – Sizzle", "Checkout Operator –
FreshMart") with form variants:
1. simple single page: name, email, phone, availability checkboxes (Mon..Sun), "Why do you want to work here?" textarea, resume file upload, over-18 radio.
2. multi-step: step 1 personal details -> "Next" (JS shows step 2, no request) -> step 2 experience questions + select "How did you hear about us?" -> Submit.
3. iframe-embedded form (ATS style: parent page embeds `/embed/apply/:id` in an iframe).
4. form with labels via aria-label / placeholder only (no <label>), plus a required consent checkbox.
5. a page that shows a fake captcha box (`<div class="g-recaptcha">`) so warnings are tested.
All fake companies/people are obviously fictional. Pure node:http, inline HTML/CSS/JS, no external assets.

### browser
```ts
// session.ts
export class BrowserManager {
  open(url: string): Promise<Session>              // enforces maxSessions; sandbox lockdown via context.route
  get(id: string): Session                         // throws "Unknown session"
  list(): { id: string; url: string; title: string }[]
  close(id: string): Promise<void>
  closeAll(): Promise<void>
}
export interface Session { id: string; page: Page; context: BrowserContext; createdAt: number; values: Record<string, unknown>; reviewedToken?: string }
// scan.ts
export async function scanPage(session: Session): Promise<PageSnapshot>   // walks all frames
// fill.ts
export async function fillFields(session: Session, values: { fieldId: string; value: string | boolean | string[] }[], profile: Profile | null)
  : Promise<{ results: { fieldId: string; ok: boolean; error?: string }[]; copyWarnings: { fieldId: string; report: CopyReport }[] }>
export async function clickAction(session: Session, text: string): Promise<{ ok: boolean; error?: string }>  // refuses submit-like
// submit.ts
export function approvalToken(session: Session): string            // sha256(session.id + stable JSON of session.values), 16 hex chars
export async function submitApplication(session: Session, opts: { approvalToken: string; userConfirmed: boolean })
  : Promise<{ submitted: boolean; reason?: string; confirmationText?: string; url: string }>
```
Scanner details: tag each input/textarea/select (skip hidden, submit, button, disabled, invisible) with
`data-ajh-id`; frame-qualified ids (`f3` main frame, `fr1-f3` in frame 1). Label resolution order:
`<label for>`, wrapping `<label>`, `aria-labelledby`, `aria-label`, fieldset `<legend>` + option label (radios),
`placeholder`, `name`, nearest preceding text. Radios and same-name checkboxes are grouped into one field with
`options`. `actions` = visible buttons / links with short text (<= 40 chars), max 25, with `submitsApplication`
computed per rule 3. Warnings: captcha (`.g-recaptcha`, `iframe[src*=recaptcha]`, `hcaptcha`, `cf-turnstile`),
login/password field present, "already applied" text. Page text = body innerText collapsed, max 4000 chars.

Fill details: text/textarea -> `locator.fill`; select -> match option by exact label, then case-insensitive,
then contains; radio -> pick option whose label matches the same way; checkbox group -> value string[] of
option labels; single checkbox -> boolean; file -> value "resume" means profile.resumePath, else an absolute
path that must exist. Each successful fill updates `session.values[fieldId]` (which invalidates prior approval).
Submit: refuses unless token matches & userConfirmed; refuses in dry-run unless sandbox URL; refuses if
`alreadyApplied(url)`; finds the submit control (button[type=submit], input[type=submit], or button whose text
matches submit regex) in the frame owning the most filled fields, clicks, waits for load/networkidle (max 15s),
returns new page text (first 600 chars) as `confirmationText`, logs ApplicationRecord.

## MCP tools (server.ts)

| tool | purpose |
|---|---|
| `status` | mode, profile present?, search providers, open sessions, sandbox url |
| `profile_get` / `profile_save` | read / merge-save the applicant profile |
| `resume_import` | path -> extracted text (+ store resumePath/resumeText); AI then calls profile_save with parsed fields |
| `jobs_search` | query/location/radius/limit/sources -> listings (flags ones already applied) |
| `application_open` | `urls: string[]` (1-6) opened in parallel -> PageSnapshot per url |
| `application_scan` | re-scan a session (after navigating / steps) |
| `application_fill` | session + values -> results, copy warnings, fresh snapshot |
| `application_click` | session + button/link text (navigation only, never submit) -> snapshot |
| `application_review` | session -> human-readable summary, screenshot image, approvalToken |
| `application_submit` | session + approvalToken + userConfirmed -> result |
| `application_close` | close one or all sessions |
| `applications_history` | recent application log |
| `copy_check` | score a piece of text |
| `sandbox_start` / `sandbox_submissions` | start local test job board / view what it received |

Prompt `apply_to_jobs` (args: `what`, `where`) walks the AI through: status -> profile (import resume if
missing, ask user for gaps) -> search -> shortlist with user -> open several -> fill from profile, write short
human answers, copy_check them -> review each with the user (show summary) -> submit only after "yes".
