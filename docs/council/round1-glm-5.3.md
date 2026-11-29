1. **The approval gate is cosmetic — worst hole.** `userConfirmed: true` is just an argument the AI itself passes, and `approvalToken` = `sha256(sessionId + values)` is fully knowable to the AI (it calls `application_review`, gets the token, submits — no human ever sees anything). Fix: out-of-band confirmation only the human's channel has — a terminal y/n prompt or OS notification showing the final payload, or a code printed to stderr that must be typed back. Also force `headless: 0` in live mode so a human can watch.

2. **Submit regex is bypassable.** Enter in a text field submits implicitly; icon-only/aria-labelled buttons; "Next" that submits on the last Workday step; JS `form.submit()`. Cheap fix: block/require approval on any POST with form data via `page.on("request")`, and in dry-run inject an init script that neuters `form.submit()`.

3. **Live mode has no domain allowlist** — the AI can "apply" to any URL, including a phishing mirror of a careers portal. Also: consent/legal checkboxes (background check, Fair Work declarations) are auto-fillable from profile; require per-field user confirmation for anything matching consent/authorize/declare.

4. **PII leakage.** Full profile values, DOB, reference phone numbers and page text flow through tool results into MCP client transcripts and LLM-provider logs. Redact sensitive fields in outputs; warn users transcripts persist.

5. **Real-site breakage:** (a) scanner skips hidden fields, but styled uploaders hide `input[type=file]` — keep hidden file inputs scannable, `setInputFiles` works; (b) div-based dropdowns (Seek, Workday) defeat select matching; (c) `data-ajh-id` goes stale when React re-renders after each fill (Workday/iCIMS) — re-scan after each fill or anchor to `name`/`id`; (d) Taleo/iCIMS open popups — attach `page.on("popup")` or sessions go blind; (e) default headless + Cloudflare on Indeed/Seek = captchas everywhere — add a human-handoff flow (headful, poll until solved).

6. **Missing:** email/SMS OTP handling; a back/undo navigation tool; job-description-only reading; cross-board dedupe (same job on Indeed + Seek); OTP and Workday timeout resume.

7. **Cut:** the approval token (equivalent to a plain values-diff, adds false security); multi-provider search aggregation (users will paste Seek/Indeed URLs anyway); `copy_check` scoring (keep as prompt guidance — heuristics will flag sincere short answers).
