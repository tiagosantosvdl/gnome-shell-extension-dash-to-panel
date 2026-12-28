# Dash to Panel (modified version)

[![GNOME 46–51](https://img.shields.io/badge/GNOME-46--51-blue.svg)](metadata.json)
[![License: GPL v2 or later](https://img.shields.io/badge/License-GPLv2%2B-blue.svg)](COPYING)

A modified version of [Dash to Panel](https://github.com/home-sweet-gnome/dash-to-panel), a taskbar for GNOME Shell with
application launchers, running windows, the clock and the system icons in one panel.

![Dash to Panel](media/design/png/dtp-main-p2.png)

This repository is a published copy. It takes no issues or contributions.

## What is different

- The workspace selector has its own place in the panel, in the taskbar or in the right box.
- Window buttons and tray items have separate corner radii.
- Hovering highlights the whole button, and the clock's highlight includes the notification bell.
- One setting, Status Item Spacing, sets equal gaps between all icons and texts in the tray.
- Importing settings shows the commands that the file adds to the context menus, and asks first.
- Launcher badges, which any program can send, are checked and accepted only for installed applications.
- Disabling the extension or locking the screen puts everything in GNOME Shell back.
- There are no install or update messages.

## Installation

Download the package and `SHA256SUMS` from the
[latest release](https://github.com/tiagosantosvdl/gnome-shell-extension-dash-to-panel/releases/latest), and check it with
`sha256sum --check --ignore-missing SHA256SUMS`.

- **Debian and Ubuntu:** `sudo apt install ./gnome-shell-extension-dash-to-panel-tiagosantosvdl_<version>_all.deb`
- **Gentoo:** add the [overlay](https://github.com/tiagosantosvdl/gentoo-overlay), then run
  `emerge --ask gnome-extra/gnome-shell-extension-dash-to-panel-tiagosantosvdl`; no download needed
- **Other distributions:** run
  `gnome-extensions install gnome-shell-extension-dash-to-panel-tiagosantosvdl_<version>.zip`

This version uses the settings of the original Dash to Panel, so disable the original first. Log out and back in, then run:

```sh
gnome-extensions disable dash-to-panel@jderose9.github.com
gnome-extensions enable dash-to-panel@tiagosantosvdl.github.io
```

## Use

```sh
gnome-extensions prefs dash-to-panel@tiagosantosvdl.github.io
```

- **Workspace selector:** enable GNOME's Workspace Indicator extension, then move **Workspace selector** between
  **Taskbar** and **Right box** under **Position**. It is shown on the panel that replaces GNOME's top bar.
- **Corners:** **Window button border radius** and **Tray border radius** under **Style**, from 0 (square) to 20 pixels.
- **Spacing:** **Status Item Spacing** under **Fine-Tune**. While it is set, tray item padding is not used.

For everything else, see the
[guide of the original](https://github.com/home-sweet-gnome/dash-to-panel/wiki/Enable-and-Customize#customize-it).

![Panel appearance](media/design/gif/customizable.gif)

![Window previews](media/design/gif/previews.gif)

Messages are in the journal:

```sh
journalctl --user --boot --grep 'dash-to-panel|Dash to Panel'
```

## Build from source

On Debian and Ubuntu:

```sh
sudo apt install git gettext libglib2.0-bin make python3 dpkg-dev
git clone https://github.com/tiagosantosvdl/gnome-shell-extension-dash-to-panel.git
cd gnome-shell-extension-dash-to-panel
make release
```

The packages are written to `dist/`. `make install` installs the extension for your user only.

## Credits and license

Dash to Panel is by [@jderose9](https://github.com/jderose9), [@charlesg99](https://github.com/charlesg99) and the
contributors and translators below. Much of the code comes from
[Dash to Dock](https://github.com/micheleg/dash-to-dock) and
[ZorinOS Taskbar](https://github.com/ZorinOS/zorin-taskbar). Anchor positioning uses work from
[Bottom Panel](https://github.com/Thoma5/gnome-shell-extension-bottompanel). Panel movement follows
[Frippery Move Clock](http://frippery.org/extensions/) by R M Yorston, and inline-style traversal draws on
StatusAreaHorizontalSpacing.

Licensed under [GPL-2.0-or-later](COPYING). [NOTICE](NOTICE) lists the authors, the changes and the licenses of the parts.

### Contributors

- @franglais125 for launching apps by number (w/ overlay), bug fixes, and issue support
- @LinxGem33 and @sbarrett322 for artwork, logos, screenshots and design effort
- @dziku1337 for peek mode in window previews
- @robrobinbin for configuring appMenu on/off in the panel
- @MartinPL for toggling favorites on/off in panel
- @jackwickham for thumbnail middle and right click actions
- @abakkk for centering the taskbar icons in the panel, and animated taskbar hovering
- @quasoft for changing of font weight of ungrouped application titles
- @jordanribera for using icon's dominant color as running indicator color
- @tper0700 for dynamically building context menu based on system capabilities
- @levacic for configurable minimized application title font color
- @l3nn4rt for toggling workspace switch popup
- @hlechner for adjustable show desktop line color and window preview icon size
- @ArtyomZorin for animated urgent icons
- @jvpessoa10 for additional click window cycle options
- @marksvc for assigning percent of display for panel length
- @philippun1 for GNOME 40 support :rocket:
- @HaselLoyance for toggle for notification counter badge
- @rastersoft for Desktop Icons NG integration
- @max-dw-i for symbolic icons
- @Hirnmoder for Beautify DTP and panel border
- @JimBroad for grayscale icons
- @lufog for Gnome 50 support

### Bug fixes
@imrvelj, @Teslator, @bil-elmoussaoui, @brandon-schumann, @sw9, @rockon999 , @lexruee, @3v1n0, @freeroot, @moqmar, @ArtyomZorin, @lkc0987, @saibotk, @vanillajonathan, @Zkdc, @leebickmtu, @l3nn4rt, @Melix19, @Aikatsui, @melix99, @kyrillzorin, @oneshadab, @CorvetteCole, @vantu5z, @spectreseven1138, @aperezdc, @smedir, @lucaxvi, @andyholmes, @vowstar, @T99Rots, @City-busz, @guoqiyi, @gcrabbe, @Anduin2017, @xalt7x, @Survolog, @TorosFanny

### Documentation
@BoQsc, @zakkak, @dandv, @elliotwutingfeng

### Translations
@frnogueira / @victorwpbastos / @vagkaefer / @jotavionm (pt_BR), @zeten30 / @Amereyeu (cs), @franglais125 / @calotam / @oeramirez / @jhonatanseminario / @oscfdezdz (es), @LaurentTreguier / @SolarLiner / @DelphinPETER (fr), @elsieholmes / @xalt7x (uk), @hosiet / @zhmars (zh\_CN), @jonnius / @linuxr01 / @Etamuk / @daPhipz (de), @urbalazs / @pappfer (hu), @crayxt (kk), @pkomur / @MartinPL / @alex4401 / @konradmb / @alewicki95 / @0rzech (pl), @AlexGluck / @GoodNike / @rjapolov / @vantu5z / @Keleth / @code-ascend / @antohami (ru), @sicklylife-jp / @ryonakano / @nexryai / @Umoxfo (ja), @oltulu / @TeknoMobil / @daenney / @osmancoskun (tr), @sbadux / @kowalski7cc / @l3nn4rt / @albanobattistella (it), @OriginCode / @pan93412 (zh\_TW), @ojn (sv), @frandieguez (gl), @kuroehanako / @MarongHappy (ko), @jose1711 / @dodog (sk), @eshagh79 (fa), @EkaterinePapava (ka), @jamalkamaladdin (az)
