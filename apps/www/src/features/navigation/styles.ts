export const navigationStyles = `
.station-navigation .menu-sheet .menu-grip {
  display: block;
  width: 2.5rem;
  height: 0.25rem;
  background: var(--foreground);
  opacity: 0.35;
  transition:
    opacity 160ms ease-out,
    transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
}
.station-navigation .mobile-menu-dialog:popover-open { display: block; }
.station-navigation .menu-sheet[data-starting-style] { transform: translateY(100%); }
.station-navigation .mobile-menu-backdrop[data-starting-style] { opacity: 0; }
.station-navigation .menu-sheet[data-ending-style] {
  transition-duration: 240ms;
  transition-timing-function: cubic-bezier(0.4, 0, 1, 1);
}
.station-navigation .mobile-menu-backdrop[data-ending-style] { transition-duration: 240ms; }
.station-navigation .station-fallback { display: none; }
@media (scripting: none) {
  .station-navigation .station-fallback {
    display: flex;
    position: fixed;
    inset-inline: 0;
    bottom: 0;
    z-index: 40;
    background: var(--background);
  }
  .station-navigation .station-desktop,
  .station-navigation .mobile-dock { display: none; }
}
`
