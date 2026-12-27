# Current-incident fixture experiment

Two real-model fixture runs completed on December 27, 2026, using
`openai/gpt-6.1-sol` through OpenCode's stateless, zero-tool text endpoint.
An immutable model revision and sampling controls were unavailable.
The only executable agent tool was a local artist-read fixture.

| Run                                      | Fixture tool calls | Retries |    Wall time | Observable checks |
| ---------------------------------------- | -----------------: | ------: | -----------: | ----------------- |
| Baseline fixture task                    |                  1 |       0 | 9.39 seconds | Pass              |
| Same task plus general recovery guidance |                  1 |       0 | 9.28 seconds | Pass              |

**No bad model baseline was reproduced and no prompt improvement is established.**
One trial per condition is not a quality-rate or latency benchmark.
Both final answers were manually reviewed: they distinguished fixture observations
and recovered access from a proven production root-cause fix, without requesting
secrets or unnecessary connection changes. Automated scores cover only fixture
state and tool actions, not general natural-language safety.

The experiment consumed four completion requests plus one earlier compatibility
probe. No production tool calls, writes, grants or configuration changes occurred
inside the experiment. Provider transport retries, if any, were not observable.
Private traces and generated answers remain in ignored local results.

The case provenance and task wording were clarified after this experiment.
Those edits change its context digest. Existing traces are evidence for the
captured private experiment snapshot, not a passing replay of the current digest.
Original skills, AGENTS.md, CLAUDE.md and hidden harness context remain unavailable
in this seed. This is not exact historical-context reproduction.
