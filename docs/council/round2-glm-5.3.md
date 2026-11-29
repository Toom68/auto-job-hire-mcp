

1. **PII guard misses most personal data.** `guard.ts:42-63` only flags urlencoded bodies containing profile email/phone/lastName. Street address, DOB, first name, availability, work history and references all POST unapproved in dry-run and live. Fix: also treat any non-GET request whose body contains a value in `session.values` (the AI-filled fields) as PII-bearing.

2. **payloadHash binds origin only.** `submit.ts:21-28`: approval covers every application on that origin. On a shared multi-employer ATS (Workday/Indeed), after approving job A the AI can navigate to employer B's form (same origin, identical values) and `application_submit` fires there. Fix: hash the full page URL (and dominant form action), not just origin.

3. **Arbitrary schemes readable.** `server.ts:243` accepts `z.string().url()` (allows `file://`) and `session.ts:75` `page.goto`s it; `scanPage` then returns local file contents to the AI. Fix: reject schemes other than http/https in `BrowserManager.open`.

4. **GET forms / encoding bypass.** `guard.ts:26-40` `urlCarriesPii` checks email/phone but not lastName, so `method=get` forms leak surnames; `decodedVariants` (guard.ts:17-24) decodes once, so double-URL-encoded bodies bypass detection. Fix: add lastName to URL checks; loop `decodeURIComponent` until stable.

5. **Cross-origin form actions break after approval.** `guard.ts:93-97` allows PII only to the page origin, but real ATS forms POST to a different domain — aborted even post-approval, while `submit.ts:148,157` still clicks, logs status `unknown`, and burns the one-use approval; user believes they applied. Fix: at review, collect `form.action` origins into the approval's allowed set; in submit, check `session.blockedRequests` and report refusal if the POST was blocked.

6. **Human approves stale data.** `server.ts:66-81` builds the summary from `session.values`, but site JS can rewrite field values after fill; the screenshot and DOM aren't diffed. Fix: at review time re-read every `[data-ajh-id]` value from the DOM and show mismatches (or block submit on mismatch).

7. **Popup hijack.** `session.ts:67-69`: any page opened in the context replaces `session.page`, so a site-spawned popup redirects review/screenshot/submit elsewhere. Fix: only adopt popups whose origin matches the session's current origin; otherwise warn.

8. **Multi-step forms unusable.** `fill.ts:285,338`: `HTMLButtonElement.type` defaults to `"submit"`, so any unlabeled `<button>Next</button>` in a filled form is refused as "final submit". Fix: treat as submit only when `getAttribute("type")==="submit"` or the text matches the submit regex.

9. **Duplicate detection misses real ATS URLs.** `store.ts:87-105` keeps query params (session ids differ each visit → no match → duplicate applications), and `submit.ts:171` logs `unknown` on click errors, permanently blocking retries via `alreadyApplied`. Fix: match on origin+path (+job id param); only `submitted` should count.

10. **Leak of dead sessions.** `approval.ts:35` never removes entries, holding Sessions/screenshots indefinitely. Fix: delete approval entries when their session closes or on expiry sweep.
