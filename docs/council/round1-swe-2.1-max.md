1. **Critical: approval is forgeable.** `userConfirmed` is controlled by the constrained AI, and the deterministic token hash uses knowable inputs. Require a server-generated single-use random nonce, expiry, binding to origin/URL/values/action, and out-of-band local confirmation—not a model-supplied boolean. [SPEC.md:10-12](file:///Users/thomasmaynard/orca/projects/Auto%20Job%20Hire%20MCP/docs/SPEC.md) [SPEC.md:130-132](file:///Users/thomasmaynard/orca/projects/Auto%20Job%20Hire%20MCP/docs/SPEC.md)

2. **Critical: text heuristics are not a submit barrier.** “Apply”/“Continue” can be final submits, especially one-page flows; localized/icon buttons evade regex. Intercept form submits and submission-triggering XHR/fetch/navigation in-browser; release only with an approval nonce.

3. **Dry-run can leak before submission.** Validation, autosave, analytics, and session replay may transmit keystrokes on real sites. Treat filling as exposure, block obvious telemetry, and use sandbox for rehearsal.

4. **PII retention/exposure is underspecified.** Screenshots/summaries enter MCP/client logs; `values` may persist DOB, referee contacts, work rights, and resume facts. Redact/minimize, enforce `0700` on home and `0600` on every file, add retention/deletion. [types.ts:141-152](file:///Users/thomasmaynard/orca/projects/Auto%20Job%20Hire%20MCP/src/types.ts) [config.ts:24-32](file:///Users/thomasmaynard/orca/projects/Auto%20Job%20Hire%20MCP/src/config.ts)

5. **Generic scanning will fail on real ATSs.** Workday/Taleo/iCIMS use shadow DOM, custom listboxes, async redraws, and date/phone/address widgets; Greenhouse/Lever hide file inputs; Seek/employer portals add iframes/account walls. Detect ATS hostnames, build adapters for top targets, and use ARIA/shadow-DOM-aware fallback.

6. **Login/captcha/bot detection are core flows.** Headless mode increases detection and prevents takeover. Add headed sessions, isolated persistent profiles, and explicit human-handoff/resume tools; never bypass captchas.

7. **Targeting is brittle.** DOM-order IDs change; duplicate short button text is ambiguous; fuzzy select can choose wrong legal answers. Use click-target IDs, stable handles/selectors, post-fill verification, rescan each step, exact choices or explicit disambiguation.

8. **Completion detection will misreport.** `networkidle` may never occur; SPAs may not navigate; confirmation may arrive by email. Prefer adapter-specific response/URL/DOM signals and report `unknown` rather than false success/failure.

9. **Missing seamless features:** typed documents (resume/cover letter/right-to-work), structured day/time availability, reusable question-answer memory, and canonical dedupe. Naively stripping query strings breaks Indeed-style job identifiers and ATS variants.

10. **Cut for v1:** elaborate copy scoring, multi-provider aggregation, and six parallel sessions. Start single-session with user-supplied URLs plus one provider and a simple length/banned-phrase lint; retain the sandbox.
