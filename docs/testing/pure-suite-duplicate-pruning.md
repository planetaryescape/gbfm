# Pure-suite duplicate pruning

Base revision: `fa40383db12c1ddb74c3e404518768c24178db24` (`origin/prod`, 2026-11-29).

The Effect UI retirement left three WWW pure suites at their legacy paths after their modules moved to `src/domain`. Each legacy copy imported the same module as the colocated owner suite, and each body was identical. The legacy copies were deleted. The owner suites are unchanged.

| Deleted (`apps/www/src`) | Retained owner suite | Cases | Import-stripped SHA-256 prefix |
| --- | --- | --- | --- |
| `page/shows/host-links.test.ts` | `domain/shows/host-links.test.ts` | 3 | `2358cb28ed73bd34` |
| `view/rich-content/music-mentions.test.ts` | `domain/editorial/music-mentions.test.ts` | 4 | `2a34ab22ef9ed448` |
| `view/rich-content/spotlight-presentation.test.ts` | `domain/editorial/spotlight-presentation.test.ts` | 4 | `7a1e4a4ba8561ca4` |

Method: drop lines matching `^import .* from '` from each file, then hash the remainder. Both files in each pair produce the same hash. The only differences were module specifiers (`./x` versus `../../domain/.../x`), which resolve to the same file.

## Mutation check

In a disposable `git archive` copy of the base revision, with the legacy copies deleted, one targeted defect was planted in each module in turn. The retained owner suite was run, the file was restored byte-identical and the suite was rerun.

| Module | Planted defect | Retained failure | After restore |
| --- | --- | --- | --- |
| `domain/shows/host-links.ts` | Text after the first mention is no longer linked | `links every mention of a host to their profile` | 3/3 pass |
| `domain/editorial/music-mentions.ts` | Ambiguous titles (`!== 1` changed to `=== 0`) are linked | `leaves ambiguous titles and unrelated prose unlinked` | 4/4 pass |
| `domain/editorial/spotlight-presentation.ts` | Closing prose no longer stops at the next heading | `moves explicitly separated closing prose to the ending without consuming later notes` | 4/4 pass |

## Counts

`cd apps/www && bun run unit`: 211 files and 1,554 tests before, 208 files and 1,543 tests after. All passed both times.
