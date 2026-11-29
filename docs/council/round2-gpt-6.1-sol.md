1. **`src/browser/guard.ts:26,42,113` — Unapproved PII escapes.** GET paths, surname-only queries, addresses, encoded bodies and WebSocket handshake URLs bypass detection. Changing the AI-editable profile also defeats matching against previously filled details. Fix: retain session identity and enforce fail-closed egress once personal data enters a page; inspect WebSocket handshakes before connecting.

2. **`src/search/adzuna.ts:47,53`; `src/search/jooble.ts:36` — Search bypasses approval entirely.** AI-controlled query/location strings go directly through Node fetch, including in dry-run. They can contain the applicant’s personal data. Fix: apply a shared outbound policy to search and require approval for personal search parameters.

3. **`src/browser/guard.ts:104` — Redirect destinations escape enforcement.** Playwright routing checks the initial request; a 307/308 can forward an approved POST body to an unapproved origin. Fix: enforce policy at every redirect hop using an outbound proxy or equivalent interceptor; reject unchecked redirects.

4. **`src/browser/guard.ts:93,116`; `src/browser/fill.ts:251,261` — Approval grants unrestricted same-origin sending.** Guards ignore hash, expiry and consumption. During filling, changed values can autosave before approval is revoked. Fix: revoke before mutations and authorize only the exact reviewed outbound transaction.

5. **`src/browser/submit.ts:21`; `src/server.ts:68` — The hash and review describe bookkeeping, not transmitted data.** DOM changes, prefilled/hidden fields, consent defaults and changed job/form actions remain unbound. Cross-origin ATS frames also inherit the wrong destination. Fix: review/hash actual form values, file bytes, frame, action, method and job identity; verify the outgoing payload.

6. **`src/approval.ts:76,139,243,246` — Decisions are replayable and rejection does not revoke approval.** Reposting Approve resets consumption; Reject leaves `session.approval` intact. Fix: permit only pending-to-terminal transitions, revoke on rejection, and enforce expiry during sending.

7. **`src/browser/submit.ts:132,141,143` — Concurrent submits can duplicate applications.** Both calls can pass consumption checks before awaiting control discovery. Fix: serialize session operations and atomically consume authorization before clicking.

8. **`src/browser/scan.ts:149,301`; `src/browser/fill.ts:90,102` — Replaced wizard steps reuse numeric IDs.** Old answers acquire new labels or get overwritten. Fix: preserve stable field identities and historical labels; require an unambiguous label/name match.

9. **`src/browser/session.ts:34,43` — Parallel opens race browser creation and capacity checks.** Multiple Chromium processes launch, with only the last tracked. Fix: share a launch promise and reserve session slots before awaiting.

10. **`src/browser/fill.ts:338` — Ordinary submit-type “Next” buttons are refused after filling.** Fix: support reviewed intermediate POST steps while retaining network approval enforcement.