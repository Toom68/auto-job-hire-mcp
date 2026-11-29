# auto-job-hire-mcp

An MCP server that lets your AI assistant (Codex CLI, Devin CLI, Claude, Cursor and others) **find jobs and fill out online applications for you**. It's built for entry-level and casual work like fast food, retail, hospitality and warehouse jobs.

The AI makes the decisions: which jobs fit, and what to write in each box, using your resume and profile. This server opens the application pages (several at once), reads the forms, types the answers, ticks the boxes and uploads your resume. **Nothing is sent until you approve it yourself**, through a channel the AI can't access.

```
you: "apply for crew / retail jobs near Springfield, weekends and after school"
 AI: status -> profile -> jobs_search -> (you pick) -> application_open x3
     -> application_fill (+ copy_check) -> application_review
 you: click Approve on the approval page that opens in your browser
 AI: application_submit -> applications_history
```

## Safety model

| Guard | What it does |
|---|---|
| **Out-of-band approval** | `application_review` opens an approval page in **your** browser. The page shows every field, any consent answers (highlighted), attachments and a screenshot. The page URL has a secret the AI never sees, so the AI can't approve for you. Change any value after approval and the approval is cancelled. |
| **Network PII guard** | Every automation browser context intercepts outgoing requests. If a request would carry your email, phone or surname (as a POST/PUT body, multipart upload, GET query string or websocket message), it is **aborted** until you approve. This also catches autosave, "Next" steps that post data, pressing Enter to submit, and `form.submit()`. |
| **Modes** | `sandbox`: the browser can only reach the local fake job board. `dry-run` (default): real sites can be opened and filled, but your details never leave the machine. `live`: sends only after you approve. |
| **No submit clicks** | `application_click` won't press final submit buttons. Submitting only happens through `application_submit`. |
| **Upload allowlist** | The only files that can be uploaded are your imported resume and files in `~/.jobhire/documents`. |
| **No invented facts** | The tools tell the AI to use only your profile or what you tell it, and to ask before ticking consent or background-check boxes. |
| **Private storage** | Profile, resume and application history live in `~/.jobhire` (directory `0700`, files `0600`). None of it goes in the repo. |

## Copy that doesn't read as AI-written

Applications rejected for robotic copy are the main risk, so:
- The server instructions give the AI a writing guide: short, plain, first person, contractions, specific facts (availability, distance, experience), sized to fit the box.
- `copy_check` scores text for AI tells (buzzwords like *passionate*, *leverage* or *fast-paced environment*, em dashes, "Furthermore", rule-of-three lists, answers that are too long). `application_fill` runs it automatically on every free-text answer and flags anything that needs a rewrite.

## Install

Requirements: Node 20 or newer. On first install, Playwright downloads Chromium (about 150 MB).

```bash
git clone https://github.com/Toom68/auto-job-hire-mcp && cd auto-job-hire-mcp
npm install && npm run build
```

### Codex CLI
```bash
codex mcp add jobhire --env JOBHIRE_MODE=dry-run -- node /path/to/auto-job-hire-mcp/dist/index.js
```
In `~/.codex/config.toml`, raise the timeouts and choose how much Codex should ask (the real submit gate is the approval page either way):
```toml
[mcp_servers.jobhire]
tool_timeout_sec = 180
default_tools_approval_mode = "approve"   # or "writes" to be asked before every form action
```

### Devin CLI
```bash
devin mcp add -s user jobhire --env JOBHIRE_MODE=dry-run -- node /path/to/auto-job-hire-mcp/dist/index.js
```
Or install it as a **plugin**. This includes the MCP server (run through `npx github:Toom68/auto-job-hire-mcp`) and the `/auto-job-hire:apply-to-jobs` skill:
```bash
devin plugins install Toom68/auto-job-hire-mcp
```
Prompts show up as `/mcp__jobhire__apply_to_jobs`.

### Claude Code / Claude Desktop / Cursor / any MCP client
```json
{ "mcpServers": { "jobhire": { "command": "node", "args": ["/path/to/auto-job-hire-mcp/dist/index.js"], "env": { "JOBHIRE_MODE": "dry-run" } } } }
```

## Configuration (env vars)

| Variable | Default | |
|---|---|---|
| `JOBHIRE_MODE` | `dry-run` | `sandbox` / `dry-run` / `live` |
| `JOBHIRE_HOME` | `~/.jobhire` | where your profile, documents and history are stored |
| `JOBHIRE_HEADLESS` | headed (headless in sandbox) | `1` hides the browser window, `0` shows it. Keep it visible on real sites so you can handle captchas and logins. |
| `JOBHIRE_APPROVAL` | `browser` | `elicit` uses the MCP client's own approval dialog where supported. Only use it if your client never auto-accepts elicitations. |
| `JOBHIRE_MAX_SESSIONS` | `6` | max applications open at once |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `ADZUNA_COUNTRY` | none, `au` | job search through [Adzuna](https://developer.adzuna.com/) (free key) |
| `JOOBLE_API_KEY` | none | job search through [Jooble](https://jooble.org/api/about) (free key) |

With no search keys set, the AI can use its own web search and pass the job URLs to `application_open`.

## Tools

`status`, `profile_get`, `profile_save`, `resume_import`, `jobs_search`, `application_open` (up to 6 URLs in parallel), `application_scan`, `application_fill`, `application_click`, `application_review`, `application_approval_status`, `application_submit`, `application_close`, `applications_history`, `copy_check`, `sandbox_start`, `sandbox_submissions`, plus the `apply_to_jobs` prompt.

## Practice in the sandbox first

```bash
JOBHIRE_MODE=sandbox JOBHIRE_HOME=/tmp/jobhire-test node dist/index.js   # or: npm run sandbox to just browse the fake board
```
The sandbox is a local fake job board with six fictional jobs and five form styles: a simple single page, multi-step, an iframe-embedded ATS, an aria-only form with a hidden file input and consent box, and a captcha page. Test with fake details only.

## Development

```bash
npm test          # unit + browser + full MCP end-to-end tests (sandbox only, no network)
npm run typecheck
```
`docs/SPEC.md` is the design contract. `docs/council/` has the design and code reviews, and `docs/testing/` has transcripts of real runs inside Codex CLI and Devin CLI against the sandbox.

## Limitations

- Big ATS portals (Workday, Taleo, iCIMS) often need an account, use custom widgets and run multi-step flows. The scanner handles standard inputs, ARIA comboboxes, iframes and hidden file inputs, but expect to step in sometimes. Logins, captchas and one-time codes are always handed back to you.
- Field values and page text pass through your AI provider like any other conversation content.
- Use it responsibly and only apply for jobs you actually want.
