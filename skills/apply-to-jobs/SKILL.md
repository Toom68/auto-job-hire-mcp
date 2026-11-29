---
name: apply-to-jobs
description: Find entry-level jobs (fast food, retail, hospitality, warehouse) and fill out the applications for the user with the jobhire MCP tools, getting their approval before each one is sent.
---

Use the `jobhire` MCP tools.

1. `status` - check the mode. `sandbox` = fake local job board, `dry-run` = real sites but nothing is sent, `live` = sends after approval. Say which mode you're in.
2. `profile_get`. If there's no profile, ask for the user's resume path, call `resume_import`, pull out the details and `profile_save` them. Ask about anything forms usually want that's missing: availability, work rights, 18+, transport, start date. Never make facts up.
3. `jobs_search` (or use your own web search and collect job URLs). Show a short list and let the user choose.
4. `application_open` with several URLs at once. Use `application_click` for "Apply now" / "Next" / "Continue".
5. `application_fill` from the profile. Free-text answers: 1-3 short sentences, first person, contractions, specific (availability, how close they live, relevant experience). No buzzwords, no em dashes, no "I am passionate about". Run `copy_check` and rewrite anything flagged.
6. Never tick consent, declaration or background-check boxes without asking. If a captcha, login or code appears, ask the user to handle it in the browser window, then `application_scan`.
7. `application_review` - the user approves in their browser (or a client dialog). Show them the summary as well. Then `application_approval_status` (it can wait), then `application_submit`.
8. Finish with `applications_history` and a short summary of what was sent where.
