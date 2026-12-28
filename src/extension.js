// Modified by Tiago Santos since 2026-10-10 (see NOTICE).
/*
 * Dash-To-Panel extension for Gnome 3
 * Copyright 2016 Jason DeRose (jderose9) and Charles Gagnon (charlesg99)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */

import Gio from 'gi://Gio'
import GLib from 'gi://GLib'
import Shell from 'gi://Shell'
import St from 'gi://St'

import * as Main from 'resource:///org/gnome/shell/ui/main.js'
import { EventEmitter } from 'resource:///org/gnome/shell/misc/signals.js'
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js'
import * as PanelSettings from './panelSettings.js'

import * as PanelManager from './panelManager.js'
import * as AppIcons from './appIcons.js'
import * as Utils from './utils.js'

const UBUNTU_DOCK_UUID = 'ubuntu-dock@ubuntu.com'

let panelManager
let startupCompleteHandler = 0
let ubuntuDockDelayId = 0
let enableCount = 0

export let DTP_EXTENSION = null
export let SETTINGS = null
export let DESKTOPSETTINGS = null
export let TERMINALSETTINGS = null
export let NOTIFICATIONSSETTINGS = null
export let PERSISTENTSTORAGE = null
export let EXTENSION_PATH = null
export let tracker = null

export default class DashToPanelExtension extends Extension {
  constructor(metadata) {
    super(metadata)

    //create an object that persists until gnome-shell is restarted, even if the extension is disabled
    PERSISTENTSTORAGE = {}
  }

  async enable() {
    let currentEnable = ++enableCount

    DTP_EXTENSION = this
    SETTINGS = this.getSettings('org.gnome.shell.extensions.dash-to-panel')
    DESKTOPSETTINGS = new Gio.Settings({
      schema_id: 'org.gnome.desktop.interface',
    })
    TERMINALSETTINGS = new Gio.Settings({
      schema_id: 'org.gnome.desktop.default-applications.terminal',
    })
    NOTIFICATIONSSETTINGS = new Gio.Settings({
      schema_id: 'org.gnome.desktop.notifications',
    })
    EXTENSION_PATH = this.path

    tracker = Shell.WindowTracker.get_default()

    //create a global object that can emit signals and conveniently expose functionalities to other extensions
    global.dashToPanel = new EventEmitter()

    // before the first wait, because gnome-shell can start the overview during it
    if (SETTINGS.get_boolean('hide-overview-on-startup')) {
      if (Main.layoutManager._startingUp) skipStartupOverview()

      // other extensions can delay the first start until the login has ended
      if (Main.layoutManager._startingUp || currentEnable == 1)
        closeStartupOverview()
    }

    // reset to be safe
    SETTINGS.set_boolean('prefs-opened', false)

    // without monitor ids, the settings are read by monitor index
    await PanelSettings.init(SETTINGS).catch((e) => console.log(e))

    // gnome-shell can disable the extension, and enable it again, during the wait
    if (currentEnable != enableCount) return

    // To remove later, try to map settings using monitor indexes to monitor ids
    PanelSettings.adjustMonitorSettings(SETTINGS)

    Main.layoutManager.startInOverview = !SETTINGS.get_boolean(
      'hide-overview-on-startup',
    )

    this.enableGlobalStyles()

    let completeEnable = () => {
      panelManager = new PanelManager.PanelManager()
      panelManager.enable()
      ubuntuDockDelayId = 0

      return GLib.SOURCE_REMOVE
    }

    // disable ubuntu dock if present
    if (Main.extensionManager._extensionOrder.indexOf(UBUNTU_DOCK_UUID) >= 0) {
      let disabled = global.settings.get_strv('disabled-extensions')

      if (disabled.indexOf(UBUNTU_DOCK_UUID) < 0) {
        disabled.push(UBUNTU_DOCK_UUID)
        global.settings.set_strv('disabled-extensions', disabled)

        // to disable ubuntu dock, gnome-shell disables the extensions that were
        // enabled after it and enables them again, which can include this one
        if (currentEnable != enableCount) return
      }

      // wait a bit so ubuntu dock can disable itself and restore the showappsbutton
      ubuntuDockDelayId = GLib.timeout_add(
        GLib.PRIORITY_DEFAULT,
        200,
        completeEnable,
      )
    } else completeEnable()
  }

  disable() {
    enableCount++

    if (ubuntuDockDelayId) {
      GLib.Source.remove(ubuntuDockDelayId)
      ubuntuDockDelayId = 0
    }

    PanelSettings.disable(SETTINGS)
    // there is no panel yet when enable() was still waiting
    panelManager?.disable()
    PanelSettings.clearCache()

    DTP_EXTENSION = null
    SETTINGS = null
    DESKTOPSETTINGS = null
    TERMINALSETTINGS = null
    panelManager = null

    delete global.dashToPanel

    this.disableGlobalStyles()

    AppIcons.resetRecentlyClickedApp()
  }

  openPreferences() {
    if (SETTINGS.get_boolean('prefs-opened')) {
      let prefsWindow = Utils.getAllMetaWindows().find(
        (w) =>
          w.title == 'Dash to Panel' &&
          w.wm_class == 'org.gnome.Shell.Extensions',
      )

      // the setting stays on when the preferences did not close normally
      if (prefsWindow) return Main.activateWindow(prefsWindow)
    }

    super.openPreferences()
  }

  resetGlobalStyles() {
    this.disableGlobalStyles()
    this.enableGlobalStyles()
  }

  enableGlobalStyles() {
    let globalBorderRadius = SETTINGS.get_int('global-border-radius')

    Main.layoutManager.uiGroup.add_style_class_name(
      `br${globalBorderRadius * 4}`,
    )
    Main.layoutManager.uiGroup.add_style_class_name(
      `tray-br${SETTINGS.get_int('tray-border-radius') * 4}`,
    )
  }

  disableGlobalStyles() {
    ;[0, 4, 8, 12, 16, 20].forEach((radius) => {
      Main.layoutManager.uiGroup.remove_style_class_name(`br${radius}`)
      Main.layoutManager.uiGroup.remove_style_class_name(`tray-br${radius}`)
    })
  }
}

// gnome-shell reads hasOverview twice during the login: to shrink and hide its interface,
// and to choose the animation that shows it again. Restoring the value in between would
// leave the interface hidden, so it stays off until the login ends, also when the
// extension is disabled before that.
function skipStartupOverview() {
  let { currentMode, hasOverview } = Main.sessionMode

  Main.sessionMode.hasOverview = false

  if (startupCompleteHandler) return

  startupCompleteHandler = Main.layoutManager.connect(
    'startup-complete',
    () => {
      Main.layoutManager.disconnect(startupCompleteHandler)
      startupCompleteHandler = 0

      // the lock screen has its own value
      if (Main.sessionMode.currentMode == currentMode)
        Main.sessionMode.hasOverview = hasOverview

      if (SETTINGS?.get_boolean('hide-overview-on-startup'))
        closeStartupOverview()
    },
  )
}

// From gnome-shell 50 on, the overview can be open before the extension starts.
async function closeStartupOverview() {
  let currentEnable = enableCount

  if (!Main.overview.visible) return

  // The startup animation waits for the first layout of the overview, which a hidden
  // overview does not get. The login would never end and gnome-shell would ignore all input.
  if (Main.layoutManager._startingUp) {
    await Main.overview._overview.controls.layout_manager.ensureAllocation()

    if (currentEnable != enableCount) return
  }

  let settings = St.Settings.get()

  settings.inhibit_animations()

  try {
    Main.overview.hide()
  } finally {
    settings.uninhibit_animations()
  }
}
