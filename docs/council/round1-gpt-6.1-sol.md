1. **Approval is agent-controlled.** The AI receives the token and can supply `userConfirmed: true`; neither proves human consent. Require approval through a trusted human UI, producing a single-use authorization bound to employer, requisition, destination, and reviewed payload. Hashing `session.values` misses DOM changes, autofill, hidden fields, and uploaded-file contents; revalidate immediately before submission.

2. **Click filtering cannot enforce “nothing submitted.”** Allowed “Apply,” “Next,” or “Continue” controls can finalize applications; filling fields can trigger autosaves or uploads. Dry-run therefore exposes real personal data before approval. Define separate disclosure consent, enforce final submission through narrowly supported portal flows, and refuse unknown finalization paths. Button wording is insufficient.

3. **Arbitrary file uploads enable exfiltration.** Any existing absolute path is accepted, so malicious page instructions could induce uploading local secrets. Restrict uploads to explicitly imported, user-approved documents; bind approval to file hashes. Treat page content as untrusted instructions. Redact profile/tool output and logs; specify retention, deletion, and directory permissions (`0700`). Resume paths can point outside `JOBHIRE_HOME`.

4. **Localhost is not a sandbox identity.** `isSandboxUrl()` trusts every loopback port and scheme, potentially including local proxies. Pin the server-owned origin and reject redirects outside it. Explicitly handle service workers and WebSockets rather than assuming `context.route` covers all traffic. Use synthetic profiles for sandbox fixtures.

5. **Generic form handling needs realistic fixtures.** Workday, Indeed Apply, Seek, McDonald’s/Hungry Jack’s/Woolworths portals, Greenhouse, Lever, iCIMS, and Taleo need coverage for login, custom comboboxes, repeated employment sections, conditional questions, resume parsing, and rerenders. Add local fixtures, semantic locators, validation-message extraction, rescan-after-change, and human takeover for CAPTCHA/OTP.

6. **Submission results are unreliable.** “Most filled fields,” `networkidle`, and the first 600 characters cannot establish success. Track explicit review/final-submit states and confirmation identifiers; record ambiguous outcomes as `unknown`, without automatic retries. Preserve requisition query parameters for duplicate detection.

7. **Add seamless recovery.** Provide headed pause/resume, structured availability/work-rights answers, per-step checkpoints, and review showing every answer plus attachments across frames and steps.

8. **Cut copy policing first.** The numeric “AI score” and punctuation heuristics are unsupported distractions. Keep short writing guidance; prioritize consent enforcement and recovery.