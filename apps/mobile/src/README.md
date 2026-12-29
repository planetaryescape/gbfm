# Mobile source map

The brief is `docs/design/mobile-redesign.md`. This page says what already exists and who owns each folder.

## Working in parallel

- Build your screens inside your feature folder. Each route file already renders one component from there, so you should not need to edit `app/`.
- Set screen titles, header buttons and header visibility from your screen with `<Stack.Screen options={...} />`, not in a layout.
- Files under `components/`, `music/`, `navigation/`, `theme/`, `store/`, `api/client.ts`, `app/`, `package.json`, `app.json` and `bun.lock` are shared. Add a new file instead of changing one. If a shared file is wrong, report it and keep the fix to its own small commit.
- Put new requests in a new `api/<name>.ts` file, and new shared data in a new `store/atoms/<name>.ts` file.

| Thread    | Owns                 | Existing code it takes over                                                                                        |
| --------- | -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Listening | `features/listening` | none                                                                                                               |
| Player    | `features/player`    | `components/NowPlaying`, `audio`                                                                                   |
| Posts     | `features/posts`     | `components/Tweets`, `components/Editorial`, `tweets`, `editorial`                                                 |
| Library   | `features/library`   | `favorites`                                                                                                        |
| Search    | `features/search`    | none                                                                                                               |
| Account   | `features/account`   | `components/Profile`, `components/Login.tsx`, `spotify`, `app/settings`, `app/expo-sharing.tsx`, `app/writing.tsx` |

## Routes

Build links with `routes` from `navigation/routes.ts`. Never type a path by hand.

| Where                                                         | Routes                                                                                                                                                                            |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tab roots                                                     | `/`, `/(tabs)/(tweets)`, `/library`, `/search`                                                                                                                                    |
| Shared by every tab, with the tab bar and mini player visible | `/mixes`, `/mix/[slug]`, `/shows`, `/show/[slug]`, `/editorial`, `/editorial/[slug]`, `/tag/[tag]`, `/labels`, `/label/[slug]`, `/djs`, `/dj/[username]`                          |
| Tweets tab                                                    | `/tweet/[slug]`, `/replies/[slug]` (sheet), `/month` (sheet), `/archive`                                                                                                          |
| Player                                                        | `/now-playing` (modal), `/queue` (sheet)                                                                                                                                          |
| Library                                                       | `/pile/[id]`, `/pile/new`, `/reminders/new`, `/music-reminders` (old, opens the website)                                                                                          |
| Account                                                       | `/account` (sheet), `/account/edit-profile`, `/account/sign-in-details`, `/account/emails`, `/account/spotify`, `/account/help`, `/sign-in`, `/create-account`, `/reset-password` |
| Kept from before                                              | `/compose`, `/expo-sharing`, `/writing` (private account tweet drafts), `/profile` (redirects to `/account`)                                                                      |

Shared pages live in `app/(tabs)/(home,tweets,library,search)`. A push opens the page in the current tab. A link from outside the app opens it in Home. The player and sheets sit above the tabs, so close them before pushing a shared page.

Saved, To hear and Reminders are tabs inside `/library`. The player tracklist is a state of `/now-playing`. Neither has its own route.

Account and the composer both open `/writing`. Its summaries are prose only, fetched with the current session and never cached on disk. Local draft recovery stays in the composer. A restored private account draft can be saved privately again or explicitly posted; it does not hydrate public music or artwork.

Sign-in continuations accept only known destinations and public slugs. Save, follow and incoming-share continuations return to the relevant screen and ask the listener to choose the action again. They never replay a write or put shared text, URLs or tokens into continuation parameters. Continuations do not survive process death.

### Native link handoff

The app registers the `gbfm` custom scheme. `+native-intent.ts` maps delivered canonical website content paths to existing native routes; it leaves current custom-scheme links unchanged. This mapping does not make HTTPS links open the app. Website association files, platform entitlements and their deployment remain outside this mobile-source change. Password-reset and signup website fallbacks remain website flows.

Verify cold and warm custom-scheme links, incoming shares through sign-in, native tab selection and sheet dismissal on a phone. Source and logic checks do not verify OS delivery, native rendering or lockscreen playback.

## Components

| Need              | Use                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Text              | `AppText` with a `variant` and `tone`                                                                                                       |
| Page              | `ScrollScreen` for scrolling pages (`hasHeader={false}` on tab roots, `bleed` when artwork runs under the header), `Screen` for fixed pages |
| Titles            | `LargeTitleHeader`, `SectionTitle`, `Wordmark`                                                                                              |
| Floating controls | `GlassRoundButton`, `GlassPill`, `GlassSurface`                                                                                             |
| Buttons           | `Button` with `primary`, `secondary`, `quiet` or `destructive`                                                                              |
| Icons             | `Symbol`. `icons/Glyph` is the old set                                                                                                      |
| Menus             | `HeaderOverflowMenu` where the native header shows, `OverflowMenu` elsewhere                                                                |
| Rows              | `ListRow`, `MixRow`, `MixNumber`, `SettingsSection`, `SettingsRow`, `SettingsToggle`                                                        |
| Pictures          | `Artwork` (mix, then show, then texture), `Avatar`, `CachedImage`                                                                           |
| Shows             | `ShowCard`, `ShowLettering` for the show page header                                                                                        |
| Input             | `TextField`, `SearchField`, `TextTabs`, `Chip`, `ChipGroup`                                                                                 |
| Progress          | `ProgressLine`                                                                                                                              |
| States            | `ResultView` (loading, error, data), `LoadingRows`, `LoadingBlock`, `EmptyState`, `ErrorState`, `OfflineBanner`, `SignInPrompt`             |
| Sheets            | A sheet route first. `BottomSheet` when the content belongs to one screen                                                                   |

## Helpers

- `music/mixSummary.ts`: number, title and artists for a mix. `music/mixTitle.ts` and `music/tracklist.ts` hold the parsing. `tracklistOf` reads both list and detail responses.
- `music/groupByYear.ts`: sections for a `SectionList`.
- `music/palette.ts`: `colourPair(slug, number)`. Numbers use `deep` in light mode and `pale` in dark mode. Show cards use both.
- `music/artwork.ts`: picks the picture and detects the shared default cover. Pass `draft` so a private preview never loads artwork.
- `store/atoms/mixes.ts`: every published mix, cached on the device. Use it for lists, tags and years.
- `store/useSession.ts`, `store/useRequireSignIn.ts`, `store/useIsOffline.ts`.
- `theme/colors.ts`: `background`, `ink`, `dim`, `line`, `fill`, `tint`, `raised`, `error`, `success`, `warning`. The other names serve old screens only.
- `theme/type.ts`, `theme/shape.ts`: text styles, radii and spacing. JetBrains Mono is only for `wordmark`, `mixNumber` and `timestamp`.

## API

`publicApi.<group>` is a client for requests that need no account. `signedInApi(group, token)` sends the session; get the token from `useSession()`.

```ts
const labels = publicApi.music.pipe(Effect.flatMap((music) => music.listLabels()))
const saved = signedInApi('favorites', session.token)
```

Cache public results with `makeCachedAtom`. Keep signed-in results in `Atom.make` only, and filter public lists with `publishedOnly`, so drafts never reach the disk.

## Known gaps

- The API does not return a mix's length. `MixRow` shows one only when you pass `seconds` from the device.
- `@expo/ui` also provides a native date picker at `@expo/ui/community/datetime-picker`.
