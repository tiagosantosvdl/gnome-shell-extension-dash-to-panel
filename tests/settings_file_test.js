// Run with: gjs -m tests/settings_file_test.js
// Which commands are found in a file of saved settings.
import { getEntriesInSettingsFile, parseEntries } from '../src/contextMenu.js'

const read = (text) => {
  try {
    return JSON.stringify(
      getEntriesInSettingsFile(new TextEncoder().encode(text)).map((e) => [e.title, e.cmd]),
    )
  } catch (e) {
    return 'refused'
  }
}

function equal(actual, expected, message) {
  if (actual !== expected)
    throw new Error(`${message}: expected ${expected}, got ${actual}`)
}

const entries = `context-menu-entries='[{"title":"Files","cmd":"evil --now"}]'`
const found = '[["Files","evil --now"]]'

equal(read(''), '[]', 'an empty file')
equal(read('[/]\npanel-size=48\nshow-favorites=true\n'), '[]', 'no commands')
equal(read(`[/]\n${entries}\n`), found, 'a menu entry')

// dconf writes all of these to the same setting
equal(read(`[//]\n${entries}\n`), found, 'another way to write the group')
equal(read(`[/]\n/${entries}\n`), found, 'another way to write the key')
equal(read(`[/]\npanel-size=1\n[/]\n${entries}\n`), found, 'a second group')
equal(
  read(`[/]\ncontext-menu-entries=@s "[{\\"title\\":\\"Files\\",\\"cmd\\":\\"evil --now\\"}]"\n`),
  found,
  'another way to write the value',
)

equal(
  read(`[/]
panel-context-menu-commands=['evil a', 'evil b']
panel-context-menu-titles=['One']
show-apps-button-context-menu-commands=['evil c']
show-apps-button-context-menu-titles=['Three']
`),
  '[["One","evil a"],["","evil b"],["Three","evil c"]]',
  'the lists of commands',
)

equal(read('[/]\ncontext-menu-entries=5\n'), '[]', 'a value that is not used')
equal(read(`[/]\ncontext-menu-entries='[{'\n`), '[]', 'entries that cannot be read')
equal(read('[/]\ncontext-menu-entries=[\n'), 'refused', 'a value dconf refuses')
equal(read('no group\n'), 'refused', 'not a settings file')

equal(parseEntries('[{"title":"a","cmd":"b"},{"title":"a"},null]').length, 1, 'usable entries')
equal(parseEntries('null').length, 0, 'no list')
print('settings file test passed')
