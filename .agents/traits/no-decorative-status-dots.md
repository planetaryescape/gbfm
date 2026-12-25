---
name: no-decorative-status-dots
subject: UI chrome, account/auth indicators, and status labels in web and mobile
  interfaces
requirement: Do not add decorative colored status dots, glowing indicator
  lights, or small colored circles next to labels, user identities, auth states,
  or headings.
applicability: Applies to user interface components, status footers, headers,
  menus, badges, and metadata rows. Real functional indicators explicitly
  requested by the user (such as an unread/notification indicator or explicit
  recording/live signal) remain allowed when semantically required.
purpose: Keep interfaces restrained and free of generic AI-generated visual clutter.
---
Example removed in `apps/www/src/features/search/dialog.ts`: a small colored circle (`search-palette-auth-dot`) placed beside the signed-in account name in the Cmd+K command palette footer. Prefer plain typography, semantic icons, or existing layout structure instead of decorative status dots.