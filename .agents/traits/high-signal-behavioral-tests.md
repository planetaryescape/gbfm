---
name: high-signal-behavioral-tests
subject: Automated unit, integration, and end-to-end test files
requirement: Every test must verify meaningful project-owned runtime behavior or
  a real integration boundary that could regress. Do not add or keep tests that
  merely repeat static type guarantees, test third-party framework internals,
  assert tautological mocks that cannot fail on production bugs, or verify that
  an already-retired feature remains deleted.
applicability: Applies to Vitest unit/integration tests and Playwright browser
  specs across apps and packages. Temporary migration-parity or retirement
  checks are allowed only while the replacement is still in progress and must be
  deleted once the old path is removed.
purpose: Keep the test suite fast, flake-free, and focused on catching real
  regressions rather than inflating CI wall time and maintenance churn.
---
Derived from the 149-file (-20,753 line) test purge in PR #662. Examples of tests to avoid:
- `*.retirement.test.ts` and `*-parity.test.ts` files left behind after the legacy implementation was already deleted.
- Tests that only verify TypeScript types, Effect Schema static shapes, or literal constant objects without runtime branching.
- Tests that verify Vitest, Vite, React, Drizzle, or Cloudflare runtime behavior rather than GBFM business logic.
- Tests whose assertions cannot fail under realistic bugs (tautological mocks asserting the mock returned what it was configured to return).