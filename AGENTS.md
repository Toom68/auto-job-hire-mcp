# auto-job-hire-mcp - agent notes

- TypeScript ESM, NodeNext: relative imports end in `.js`. Node 20+.
- Build `npm run build`, typecheck `npm run typecheck`, test `npm test` (vitest: unit, Playwright browser tests, MCP stdio e2e). The e2e test runs `dist/`, so build first.
- `docs/SPEC.md` is the design contract. Safety rules in it are non-negotiable: out-of-band human approval, network PII guard, upload allowlist.
- Never test against real job sites and never use real personal data. Use `JOBHIRE_MODE=sandbox` with a temp `JOBHIRE_HOME` and fake details (Test Applicant, test@example.com, 0400 000 000).
- `JOBHIRE_APPROVAL=test-auto` only works in sandbox mode, for automated tests.
- Codex CLI testing: pass the MCP server with `-c mcp_servers.jobhire.*` overrides and `default_tools_approval_mode="approve"`. Devin CLI testing: temp dir with `.devin/mcp_config.json` and `permissions.allow: ["mcp__jobhire__*"]`.
