# Mobile redesign

The approved design for `apps/mobile`. The reference images are attached to each build thread, not stored here, because this repository is public. Where an image and this document disagree, this document wins.

## The look

- Quiet pages: near-white ground in light mode, near-black in dark mode, hairline dividers, generous spacing.
- Artwork is shown clean. Never place text, scrims or progress over artwork in the player.
- Colour appears in three places only: show cards, mix numbers, and artwork.
- One clear main action per screen, labelled "Listen" for mixes. Secondary actions go in the "..." menu.
- Native first: use the native tab bar, native sheets, native menus and iOS liquid glass for floating controls. Fall back to a plain surface where glass is unavailable.
- No coloured bands, tick-mark strips, cover grids, or hearts as the main save control.

## Tokens

| Token | Light | Dark |
| --- | --- | --- |
| background | `#f6f8f9` | `#0e1a22` |
| ink | `#13212c` | `#eef5f8` |
| dim text | `#546471` | `#9db0bc` |
| line | ink at 11% | white at 12% |
| fill | ink at 6% | white at 9% |
| tint | `#0f62c9` | `#7fd8f5` |

Mix number and default show colours, chosen by mix number modulo 7, or by a stable hash of the slug when there is no number. Use the first colour for numbers in light mode and the second in dark mode:

`#0a3d5c/#a9e4f7`, `#1a44c4/#bfd9ff`, `#a63a12/#ffd98a`, `#2a2468/#f2b3d6`, `#2f6fa8/#eef8fd`, `#7a1f45/#ffc2a0`, `#07524f/#c9f2dd`

Type: the system font everywhere, with Dynamic Type. JetBrains Mono only for the wordmark, mix numbers and timestamps. Large title 34, section title 20 to 22, body 17, supporting text 15.

Radii: artwork and cards 22 to 26, list thumbnails 8 to 12, buttons and inputs fully rounded or 16.

## Navigation

- Native tabs: Home, Tweets, Library, and Search with the native search role so it sits apart.
- The mini player is the tab bar's bottom accessory: round artwork, track name, artist, play or pause.
- Settings is no longer a tab. The avatar on Home opens an account sheet.
- The collapse control on the full player sits at the top right.

## Artwork

- Use a mix's own artwork, then its show's artwork.
- If neither exists, or the image is the shared default cover, use one of the bundled textures in `apps/mobile/assets/covers`, picked by a stable hash of the mix slug.

## Data rules

- Every value on screen comes from the API or the device. Low Tide, Night Bus, Sunday Kitchen, the replies, pile entries, reminders and Spotify devices in the images are samples. Do not ship them.
- Many tracklists put the artist and title in one string. Parse defensively and show the original string when it cannot be split.
- A mix without timestamps shows a plain tracklist that cannot be tapped to seek.
- Every list and page has loading, empty, error and offline states.
- Browsing and listening never require an account. Signed-out users see a sign-in prompt only when they try to save, follow, reply or open private data.
- Private draft previews stay private: no artwork, no sharing, never in a saved queue, never in shared caches. Do not weaken the existing tests that protect this.

## Screens

- **Listening:** Home, all mixes, mix page and menu, shows, show page, player, player tracklist, queue.
- **Tweets:** reader, jump-to menu from the title, visit a month, replies, write.
- **Editorial:** list, reader.
- **Library:** saved, to hear, pile entry, reminders, new reminder, signed out.
- **Search:** browse, results, no results, tag, labels, label, DJs, DJ.
- **Account:** account sheet, edit profile, sign-in details, emails, Spotify, help and legal, sign in, create account, reset password.
- **Edge cases:** dark mode everywhere, first open, loading, offline, shared from another app, private preview.

## Limits

- This is a mobile change. Do not change `apps/server`, database schemas, migrations, `apps/www`, or existing API contracts. If an endpoint is missing or needs a permission the app lacks, leave that part out, and report it.
- Do not deploy, publish an OTA update, run an EAS build, or push to `prod`.
- Do not send writes to the production API. Use fixtures and test layers.
