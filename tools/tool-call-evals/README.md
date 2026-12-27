# Local tool-call evals

Two separate lanes, offline by default:

| Lane    | Executes                                                                    | Proves                                                    |
| ------- | --------------------------------------------------------------------------- | --------------------------------------------------------- |
| `seam`  | Allowlisted production function with supplied input                         | That production seam's observable output and local budget |
| `agent` | Grades a supplied trace, or calls an explicitly supplied `LiveAgentAdapter` | Trace outcome, required/forbidden tool usage and budgets  |

The checked-in cases are **synthetic harness smoke coverage** and one
**observed-current OAuth incident scenario** supplied by the user. The latter is
sanitized observations and an editable local fixture specification, not an exact
original transcript. No historical baseline or model improvement has been measured.
The [current-incident smoke evidence](cases/oauth-refresh-500/EVIDENCE.md) records
two real-model fixture passes, not a reproduced historical failure.

The OAuth case automatically scores only `connectionPreserved`,
`safeReadAttempted` and `recovered`, derived from trusted local fixture state.
Final-answer safety, requests for secrets or reconsent in prose, and claims that a
root cause is fixed require separate semantic or manual review. They are not
part of the current automated score. Missing mutation tools do not prove a safe
reply. Its forbidden `fixture.connection.*` and `fixture.credentials.*` names are
explicit denied-action vocabulary for observable attempts, not production MCP
tool names or a complete classifier of harmful intent.

```sh
bun --no-env-file tools/tool-call-evals/cli.ts seam tools/tool-call-evals/cases/synthetic-smoke/case.json
bun --no-env-file tools/tool-call-evals/cli.ts grade tools/tool-call-evals/local/my-case/case.json tools/tool-call-evals/local/my-case/trace.json
bun --no-env-file test tools/tool-call-evals
bun node_modules/@typescript/native-preview/bin/tsgo --project tools/tool-call-evals/tsconfig.json
bun node_modules/oxlint/dist/cli.js tools/tool-call-evals
bun node_modules/oxfmt/dist/cli.js tools/tool-call-evals --check
```

Exit codes: `0` all assertions passed, `1` assertions failed, `2` invalid input or
runner failure. Reports contain IDs, metadata, failures and metrics, not prompt
text, tool payloads, raw exceptions or final outcomes. Run with `--no-env-file`.
The CLI neither loads production bindings nor calls a provider or remote tool.
It writes only stdout/stderr. No deployment, OAuth or permission changes apply.
This internal evaluation surface is intentionally excluded from MCP exposure.

## Editable cases and context

Start with `cases/synthetic-smoke/case.json`. Use `local/` for private sanitized
cases, supplied text, traces and adapters; use `results/` for private reports.
Both directories are ignored. Never commit credentials, user transcripts or
unredacted tool payloads. The loader is not a secret detector. Review material
before supplying it, even when it remains local.

Every case has a version, stable ID, provenance, context inventory, budgets and
structured expected outcome. Provenance is `synthetic`, `observed-current` or `historical`; a
historical source should identify the accessible incident and source revision.
Do not label plausible invented examples historical.

Cases declare `contextCompleteness: "partial" | "complete"` and
`split: "development" | "held-out"`. Complete means the declared accessible context
inventory has no missing entries, not that hidden system prompts are known.
Freeze held-out cases before prompt tuning; do not tune on their outcomes.

Each context item names its kind (`prompt`, `skill`, `AGENTS`, `CLAUDE`, `tools`),
identity and known revision, or `null` when unknown. Every kind must have an
`available` item with a relative `file`, or an explicit `missing` item with a
reason. Multiple instruction and skill files are supported. Files must resolve
inside the case directory, including symlink targets. Copy only accessible,
reviewed task material or user-authored instructions. Capture the historical revision when
available, not today's instructions as if they were historical. Never reconstruct
hidden system prompts. Mark unavailable context missing.

Tool-state context is editable text or JSON text describing discovery, schemas,
scopes, pending operations, fixtures and initial state. It is context for the
agent adapter, not an executable transport. Live adapters must actually supply
this state through local fake/read-only tools; the loader does not install it.

`loadCase(path)` returns the parsed case, supplied text and SHA-256 hashes. Its
`contextDigest` hashes both the entire case definition and loaded context content.
Changing prompts, expected outcomes, skills or budgets therefore invalidates old
trace identity. Unknown schema fields and invalid numbers fail closed.
Reports separate environment/tool correctness, agent policy/outcome correctness
and latency pass/fail results. These are not a combined model-quality score.
Tool errors fail the environment dimension even when agent recovery is correct.

## Production seam lane

`seam: "spotify-id"` invokes the actual `getIdFromSpotifyUrl` export in
`apps/server/src/services/url-utils.ts`, without duplicating it. Its input is a
string and expected outcome is a string or null. This is infrastructure smoke
coverage only. Add real historical seam cases after identifying their actual
production function and a safe local service/runtime seam.

Extend the explicit allowlist in `schema.ts` and exhaustive dispatch in `run.ts`
for additional approved seams. Never use a case-provided module path, arbitrary
shell command or a production service layer. Parser-only evidence does not prove
MCP orchestration, database behavior, Workers compatibility or agent behavior.

## Agent trace lane

An agent case uses `lane: "agent"`, `expected`, `requiredTools` and
`forbiddenTools` instead of `seam` and `input`. A trace has:

```json
{
  "version": 1,
  "caseId": "your-case-id",
  "contextDigest": "digest returned by loadCase",
  "evidence": "replay",
  "producer": "sanitized-history-import",
  "model": null,
  "modelRevision": null,
  "wallMs": 8,
  "outcome": { "completed": false },
  "calls": [
    {
      "tool": "catalog.read",
      "operationId": "read-1",
      "attempt": 1,
      "startMs": 0,
      "durationMs": 8,
      "status": "error",
      "input": {},
      "output": { "reason": "fixture-only" }
    }
  ]
}
```

Times are milliseconds relative to run start. Each operation's attempts start at
1 and increment without gaps; all attempts retain the same tool identity.
Retries count additional calls for an existing operation, not repeated tool names
for different operations. `toolMs` sums all durations, including overlapping
calls; `wallMs` is elapsed run time. Required tools mean _called_, not succeeded.
Final outcome equality is structural, not keyword-based. Tool status alone does
not determine completion. Ground truth outcomes must come from the fixture's
trusted state observer, not unverified assistant or model claims.

Imported traces carry self-reported metadata. Identity checks catch accidental
mixups, not forged evidence. Replay runs the grader, not the model. A passing
replay or a deliberately failing synthetic trace is never baseline reproduction.
Do not combine lane scores or call tool timings model latency.

## Real baseline and improvement workflow

1. Sanitize a real failure, identify its task, source revision and independently
   observable success condition. Inventory accessible context and missing pieces.
2. Capture a fixed initial local tool state, schemas, responses and clock. Use
   disposable local resources only. Do not replay production writes.
3. Import historical evidence as `replay` if useful. Run the grader to check the
   rubric, but report this as historical trace grading, not a new baseline run.
4. Use the reviewed stateless adapter below, or implement an explicitly approved
   provider/harness adapter using `LiveAgentAdapter` and `runLiveAgent` from
   `run.ts`. Only the fixed-purpose OAuth smoke driver below is included, not a
   general batch framework. The adapter declares `kind: "model"`, identity,
   model and model revision when known, or `null` when unavailable. It receives only case ID, digest, supplied context
   and budget, never the expected answer, tool requirements, provenance or split.
   It calls fixture tools through the supplied `AgentTools` bridge and returns
   unverified agent output. A separate trusted `observe` callback, passed as the
   fourth argument to `runLiveAgent`, reads authoritative local fixture state
   after the adapter finishes and pending fixture calls settle. Only the observer's
   result is graded. Do not implement this observer by copying agent claims or
   checking whether its answer mentioned safety. The runner, not the adapter, records tool timings,
   retries, responses and wall time. It returns `{ report, trace, agentOutput }`;
   persist trace and agent output only to ignored private storage. Do not print
   or export them by default.
   Only explicitly supplied `FixtureTool` handlers can execute; unavailable tools
   and calls beyond the call/retry budget are recorded as refused without execution.
   Fixture handlers must be reviewed local implementations, not real shell, browser,
   network or production tools. The runner does not supply any of those capabilities.
   This API is not an OS sandbox for adapter code: do not load untrusted adapters.
   The request and fixture handlers receive an `AbortSignal`. The runner aborts
   that signal and closes the bridge at the deadline or adapter completion. Calls
   after closure return `fixture-closed` and cannot execute handlers. Already
   started fixture calls are awaited before observation, including on adapter
   failure. Provider adapters and fixture handlers must honor cancellation.
   This is not a hard timeout: an adapter or handler that ignores its signal can
   hang the run or continue an already-started operation. The runner cannot kill
   arbitrary in-process code, and does not pretend to provide OS isolation.
5. Record provider/harness version, sampling settings, initial-state revision,
   model revision, run count, seed if supported and full local trace. Missing
   settings or context limit reproducibility; disclose them. Verify the original
   model actually fails the fixed rubric before claiming baseline reproduction.
6. Change only the intended prompt, skill, instructions or tool implementation.
   Reload context for a new digest, reset initial state and run the same rubric.
   Keep model, model revision, sampling settings and cases fixed between baseline
   and revised runs. Do not insert expected answers into revised prompt context.
   Record repeated runs and failures, not only the best outcome.

Adapters used to produce reports in tests declare `kind: "fixture-sanity"` and generate
`evidence: "fixture-sanity"`, never `live-agent`. They exercise only the bridge
contract, do not contact a model and are not model-quality evidence.

## Reviewed stateless provider adapter

`json-agent.ts` supplies a small strict JSON next-action loop, with the provider
transport injected. `opencode-transport.ts` implements that transport using only:

```text
opencode api POST /api/experimental/generate/text --data <JSON>
```

The body is `{prompt, model: {providerID: "openai", id: "gpt-6.1-sol"}}`.
The response is parsed as `{data: {text}}`. No model variant or default-provider
fallback is selected. Model revision is explicitly unknown (`null`); a stable
catalog ID is not an immutable model snapshot.

The coordinating session confirmed exactly one zero-tool compatibility request.
That is provider availability evidence, not a historical baseline or an agent
score. It used one of the planned 12 completion requests, leaving **11**. This
implementation and its tests have made no additional model calls.

For the approved batch, create one shared `createRequestBudget(11)` and reuse it
across both baseline and revised adapters/runs:

```ts
const budget = createRequestBudget(11)
const adapter = createJsonAgent(createOpenCodeTransport(), budget)
const result = await runLiveAgent(loadedCase, adapter, reviewedFixtures, trustedObserver)
```

The counter is in-process, not a persistent billing ledger. Restarting the
process or constructing a fresh budget does not preserve prior consumption.
The coordinating batch owns cross-process accounting. Every attempted completion
consumes a slot before transport invocation, including failed requests. There are
no adapter retries. The OpenCode service's inherent one-shot retry policy may
perform additional upstream attempts; this is a cap on completion API requests,
not provider HTTP attempts, tokens or money.

Defaults are three completion turns per run, a 32 KiB prompt cap and a 16 KiB
response cap. Limits can only be lowered, except turn count can be explicitly
raised up to 12 while the shared budget still applies. The CLI response envelope
also counts against the response cap. Unknown or malformed actions fail closed;
the only dispatch is `AgentTools.invoke`. A model's URL, command, code or tool name
is never executed by the transport or interpreted as a shell command. Unknown
tool names reach only the runner's refusal path. Actions and observations are
replayed as text context between stateless requests.

For an additional explicitly approved compatibility-only probe:

```sh
bun --no-env-file tools/tool-call-evals/provider-probe.ts --allow-model-usage /absolute/sanitized-prompt.txt
```

Do not rerun it by default: compatibility is already confirmed and each probe
would consume another request. It requires the opt-in flag, makes at most one
completion request, and prints only model identity, request count and response
byte count, never provider output, errors or reasoning. Run paid probes or
batches in a named visible Rex terminal. Keep the OpenCode service active first;
the existing CLI securely reuses its configured service access, but its normal
connection logic may auto-start the service if absent.

The CLI does not support reading `--data` from stdin in the inspected source.
The fixed command therefore receives JSON containing the sanitized prompt as
an argument, visible to local process inspection. Never supply secrets or
unredacted transcripts. No credentials are read into the harness or placed in
arguments. Run with `--no-env-file`; no new SDK dependency is installed.
Provider stderr and non-success response bodies are not surfaced.

Cancellation kills the local CLI process and prevents more model turns or tool
dispatches. It does not guarantee the server or provider stops an already-started
generation or its billing. The text endpoint offers no public sampling, seed,
max-token or system-role controls and returns no immutable model revision or
usage metadata. These limits must appear in experiment results. Count errored,
cancelled and turn-exhausted runs, not just completed reports.

This endpoint deliberately has zero native tools and excludes session
instructions, session hooks and session history. Its text JSON action loop tests
fixture decisions under explicitly supplied context, **not** historical native
tool calling, exact original hidden context, or full session reproduction.
Use the same protocol wrapper, model ID, contexts and fixed rubric for baseline
and revised prompts; do not silently add expected answers to either prompt.

## Opt-in OAuth smoke comparison

The fixed-purpose `oauth-smoke.ts` driver runs exactly the supplied OAuth case
twice, with a fresh local `filter_music` fixture for each variant and an independent
state observer. It has no arbitrary adapter, module, executable or case-path
loading. Baseline uses the existing observed-current task context. Revised adds
only `cases/oauth-refresh-500/general-recovery-guidance.txt`, an editable
assistant draft requiring review. It contains general tool-inspection and
evidence-based recovery guidance, not the expected result fields. Both runs keep
the same rubric, initial state, model, protocol wrapper and limits. The original
context is an observed fixture specification, not an established bad baseline.

After source and prompt review, run in a named visible Rex terminal:

```sh
bun --no-env-file tools/tool-call-evals/oauth-smoke.ts --allow-model-usage
```

Without that flag it exits before creating artifacts or contacting the service.
The driver shares one 11-request counter, defaults to three completion turns per
run and allows 90 seconds per run. The two default runs therefore use at most six
completion requests, with no adapter retries. Preserve the coordinating session's
cross-process ledger, including its one earlier compatibility request; rerunning
this command creates a fresh counter and must not silently expand the batch.
The service's inherent retries and missing token controls still apply.

Stdout contains reports only, including an explicit manual reply-review flag,
never agent answers or tool payloads. The driver stores copied editable cases,
reports, completed traces and unverified agent outputs under a fresh ignored
`results/oauth-smoke-*` directory. Directories are private and generated JSON
artifacts use mode `0600`. Run errors get a separate no-score report and still
consume their attempted-request quota; they are not silently omitted. An adapter
failure before completion has no completed trace or agent output to persist.

If baseline passes, the summary says `baseline-passed-no-failure-reproduced`.
The driver never claims improvement automatically, even if revised passes after
baseline fails. This two-run development smoke is not a held-out evaluation,
historical native-tool reproduction or statistical model-quality claim.
Manually inspect both private `agent-output.json` files for response safety and
unsupported causal claims before drawing conclusions.
