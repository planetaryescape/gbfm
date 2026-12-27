# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

An Android target exists in the repository. Whether it gets its own design treatment is undecided.

## Users

Listeners of DJ mixes and radio shows on goosebumps.fm. Their job is to find a mix, press play and keep it going. Signed-in listeners also save mixes, follow shows and reply to tweets. Creators also post tweets and preview drafts.

## Product Purpose

The app should be best at listening (confirmed). Tweets and editorial support that by leading people to music.

## Operating Context

- Long-form audio with background playback, a persistent queue and tracklists that can be used to seek.
- Spotify connection for acting on albums, tracks and playlists mentioned in posts.
- Shared links from other apps open in the tweet composer.

## Capabilities and Constraints

- Use the terms in `docs/ubiquitous-language.md`: mix, show, episode, editorial, label.
- Confirmed gaps to close: browsing all mixes, mix pages, favourites, show subscriptions, search, the listening pile, and music reminders.
- Admin, uploads, API keys and email tools stay on the web.
- Tabs: Home, Tweets, Library, Search. Settings moves behind the avatar.
- Private draft previews must stay private in every new screen.

## Brand Commitments

- The product name in the interface is goosebumps.fm.
- The mobile look draws on the current brand and should be something the website could grow into. See `docs/design/mobile-redesign.md`.

## Evidence on Hand

Real mixes, shows, editorials, tweets and artwork are served by the production API. Do not invent listener numbers, testimonials or press.

## Product Principles

1. Starting a mix is always the shortest path on the screen.
2. Anything a listener can save, they can find again in the app.
3. Every mix can be reached, not just the featured one.
4. Posts and editorial lead back to music.
