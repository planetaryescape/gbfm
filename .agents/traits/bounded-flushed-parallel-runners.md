---
name: bounded-flushed-parallel-runners
subject: Parallel CLI task runners and workspace orchestration scripts
requirement: Parallel task runner scripts must bound concurrent child processes
  to machine capacity (with an environment override), emit failing task output
  clearly after passing tasks, and explicitly flush stdout and stderr before
  calling `process.exit(1)`.
applicability: Applies to workspace runner scripts (such as
  `scripts/run-parallel.ts`) and custom Node/Bun orchestration scripts spawning
  multiple test, lint, or typecheck child processes.
purpose: Prevent CPU starvation timeouts on shared CI runners and ensure failing
  child task diagnostics are never lost to truncated stdout buffers.
---
Derived from PRs #655, #656, and #665:
- Unbounded `Promise.all(tasks.map(runTask))` launched 11 Vitest suites at once on a 4-vCPU GitHub Actions runner, starving WASM/workerd tests past their 5s timeout.
- Calling `process.stdout.write(...)` followed immediately by `process.exit(1)` in Bun truncated buffered stdout, hiding which child task actually failed.
- Use a bounded worker pool (e.g., `Math.max(2, Math.min(6, availableParallelism() - 1))` with an env override) and `await Bun.write(Bun.stdout, ...)` / `await Bun.write(Bun.stderr, ...)` before exiting.