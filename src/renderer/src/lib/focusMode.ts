// Focus rings only for people moving around with the keyboard.
//
// WebKit counts a dialog's own .focus() call as keyboard focus, so a Settings
// window or a Trash sheet opened with the mouse (or from the menu bar) painted
// a ring on whatever it focused first. Instead, `data-keyboard` on <html> marks
// that the last thing the person did was a navigation key (Tab, arrows, Space,
// Return…), and the `focus-visible` variant in index.css only draws rings
// under it. A click or tap clears it. Shortcuts like ⌘, don't count, so opening
// Settings from the keyboard after using the mouse stays ring-free.

const IGNORED = new Set(['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Escape', 'Fn'])

export function trackFocusMode(root: HTMLElement = document.documentElement) {
  const keyboard = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || IGNORED.has(event.key)) return
    // Typing in a field is not moving focus around.
    const target = event.target as HTMLElement | null
    if (target?.matches('input:not([type=radio]):not([type=checkbox]), textarea, [contenteditable]') && event.key !== 'Tab') return
    root.setAttribute('data-keyboard', '')
  }
  const pointer = () => root.removeAttribute('data-keyboard')
  window.addEventListener('keydown', keyboard, true)
  window.addEventListener('pointerdown', pointer, true)
}
