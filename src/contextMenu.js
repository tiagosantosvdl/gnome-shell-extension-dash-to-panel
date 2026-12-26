/*
 * This file is part of the Dash-To-Panel extension for Gnome 3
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
 */

// Used by the extension and by the preferences, so without Shell or Gtk imports.
import GLib from 'gi://GLib'

const ENTRIES_KEY = 'context-menu-entries'

// settings with a list of commands, and the settings with their titles
const COMMAND_KEYS = {
  'panel-context-menu-commands': 'panel-context-menu-titles',
  'show-apps-button-context-menu-commands':
    'show-apps-button-context-menu-titles',
}

/** Returns the usable entries of a context-menu-entries value. */
export function parseEntries(json) {
  try {
    return JSON.parse(json).filter(
      (e) => typeof e?.title == 'string' && typeof e.cmd == 'string',
    )
  } catch (e) {
    console.log(`Error parsing ${ENTRIES_KEY}: ${e.message}`)

    return []
  }
}

/**
 * Returns the menu entries with a command in a file of saved settings, as an
 * array of { title, cmd }. The file is read the way `dconf load` reads it; a
 * file that `dconf load` refuses throws an error.
 */
export function getEntriesInSettingsFile(contents) {
  let keyFile = new GLib.KeyFile()
  let values = {}

  keyFile.load_from_bytes(new GLib.Bytes(contents), GLib.KeyFileFlags.NONE)

  // dconf joins the group and the key into a path, in which repeated slashes
  // count as one, so a setting can be written in several ways
  for (let group of keyFile.get_groups()[0])
    for (let key of keyFile.get_keys(group)[0]) {
      let name = key.split('/').pop()
      let text = keyFile.get_value(group, key)

      values[name] = values[name] || []
      values[name].push(GLib.Variant.parse(null, text, null, null))
    }

  let getValues = (name, type) =>
    (values[name] || [])
      .filter((value) => value.get_type_string() == type)
      .map((value) => value.deepUnpack())

  let entries = getValues(ENTRIES_KEY, 's').flatMap(parseEntries)

  for (let [commandsKey, titlesKey] of Object.entries(COMMAND_KEYS)) {
    let titles = getValues(titlesKey, 'as').pop() || []

    getValues(commandsKey, 'as').forEach((commands) =>
      commands.forEach((cmd, i) =>
        entries.push({ title: titles[i] || '', cmd }),
      ),
    )
  }

  return entries.filter((e) => e.cmd)
}
