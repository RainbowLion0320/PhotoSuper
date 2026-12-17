// Portable chords name the physical, unshifted key. Mod is Command on macOS
// and Control elsewhere. Literal Control is reserved for two-modifier chords.
const codes = {
  Equal: '=',
  Minus: '-',
  Slash: '/',
  Backslash: '\\',
  Period: '.',
  Comma: ',',
  Quote: "'",
  Semicolon: ';',
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  NumpadAdd: '=',
  NumpadSubtract: '-',
  Delete: 'Backspace',
}
const shifted = Object.fromEntries(
  Array.from('~!@#$%^&*()_+{}|:"<>?').map((ch, i) => [ch, "`1234567890-=[]\\;',./"[i]]),
)
const modifiers = new Set(['Mod', 'Ctrl', 'Cmd', 'Command', 'Control', 'Shift', 'Alt', 'Opt', 'Option'])
const canon = (mods, key) =>
  ['Control', 'Mod', 'Alt', 'Shift']
    .filter((x) => mods.has(x))
    .concat(key)
    .join('+')
const aliases = { '⌥': 'Alt+', '⇧': 'Shift+', '⌘': 'Mod+', '⌃': 'Control+', '⌫': 'Backspace', '−': '-' }
const mod = (value) =>
  ['Ctrl', 'Cmd', 'Command'].includes(value) ? 'Mod' : ['Opt', 'Option'].includes(value) ? 'Alt' : value

export function shortcutKey(value) {
  if (typeof value !== 'string' || !value.length || value.length > 64) return null
  const text = value
    .trim()
    .replace(/[⌥⇧⌘⌃⌫−]/g, (x) => aliases[x])
    .replace(/^Ctrl /, 'Mod+')
  if (text.length > 1 && text.endsWith('+') && !text.endsWith('++')) return null
  const parts = text.endsWith('+')
    ? [...(text === '+' ? [] : text.slice(0, -2).split('+')), '+']
    : text.split('+')
  let key = parts.pop()
  if (!key || !parts.every((x) => modifiers.has(x))) return null
  const mods = new Set(parts.map(mod))
  if (mods.size !== parts.length || (mods.has('Control') && !mods.has('Mod'))) return null
  if (key === 'Delete') key = 'Backspace'
  if (/^[a-z]$/.test(key)) key = key.toUpperCase()
  if (Object.hasOwn(shifted, key)) {
    if (key !== '+' || !mods.has('Mod')) mods.add('Shift')
    key = shifted[key]
  }
  if (
    !/^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Backspace|Tab)$/.test(key) &&
    !Object.values(codes).includes(key)
  )
    return null
  if (key === '=' && mods.has('Mod') && !mods.has('Alt')) mods.delete('Shift')
  return canon(mods, key)
}

export function eventKey(e) {
  if (e.isComposing || e.keyCode === 229 || e.getModifierState?.('AltGraph')) return null
  const key = Object.hasOwn(codes, e.code)
    ? codes[e.code]
    : /^(Key[A-Z]|Digit[0-9]|Numpad[0-9])$/.test(e.code)
      ? e.code.slice(-1)
      : e.key
  return shortcutKey(
    (e.ctrlKey && e.metaKey ? 'Control+' : '') +
      (e.ctrlKey || e.metaKey ? 'Mod+' : '') +
      (e.altKey ? 'Alt+' : '') +
      (e.shiftKey ? 'Shift+' : '') +
      key,
  )
}

export function keyLabel(key, mac = true) {
  if (!key) return ''
  const parts = key.split('+'),
    k = parts.pop()
  if (!mac)
    return [
      ...parts.map((x) => (x === 'Mod' ? 'Ctrl' : x)),
      k === '=' && parts.includes('Mod') ? '+' : k,
    ].join('+')
  return (
    (parts.includes('Control') ? '⌃' : '') +
    (parts.includes('Shift') ? '⇧' : '') +
    (parts.includes('Alt') ? '⌥' : '') +
    (parts.includes('Mod') ? '⌘' : '') +
    (k === 'Backspace' ? '⌫' : k === '=' && parts.includes('Mod') ? '+' : k)
  )
}

export function kysKey(key, platform, tool) {
  const parts = key.split('+'),
    k = parts.pop(),
    mac = platform === 'mac'
  if (tool) {
    if (k.length !== 1) return null
    if (!parts.length) return k
    if (parts.join('') === 'Shift') return Object.keys(shifted).find((x) => shifted[x] === k) || null
    return null
  }
  if ((!mac && parts.includes('Control')) || ['Backspace', 'Tab'].includes(k)) return null
  if (!parts.includes('Mod') && !/^F\d+$/.test(k)) return null
  return (
    (parts.includes('Control') ? 'Control+' : '') +
    (parts.includes('Alt') ? (mac ? 'Opt+' : 'Alt+') : '') +
    (parts.includes('Shift') ? 'Shift+' : '') +
    (parts.includes('Mod') ? (mac ? 'Cmd+' : 'Ctrl+') : '') +
    k
  )
}
