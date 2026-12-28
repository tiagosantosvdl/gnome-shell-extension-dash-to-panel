# Dash to Panel 83

## Changed

- Text in the panel (clock, indicators and window titles) has normal weight. The
  GNOME Shell theme makes it bold. A font weight that is set for window titles in
  the preferences still applies.

## Fixed

- With "Disable show overview on startup" on, the overview could stay open after
  the login when other extensions delayed the start, and otherwise showed for
  about a second on GNOME 50 and later. It now closes as soon as Dash to Panel
  starts, without an animation.
- Disabling the extension during the login could leave the whole interface of
  GNOME Shell invisible.

## Upgrading

Settings are kept. Log out and back in to load the new version.
