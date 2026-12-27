function inside(filePath: string, root: string): boolean {
  return filePath === root || filePath.startsWith(root.endsWith('/') ? root : `${root}/`)
}

// Whether a path is, or sits inside, a folder the person asked Spaera to leave alone.
export function isLeftAlone(filePath: string, leftAlone: readonly string[]): boolean {
  if (!filePath) return false
  return leftAlone.some((root) => inside(filePath, root))
}

// Whether moving this path would take something left alone with it. Rust refuses the same before anything moves.
export function blockedByLeftAlone(filePath: string, leftAlone: readonly string[]): boolean {
  if (!filePath) return false
  return leftAlone.some((root) => inside(filePath, root) || inside(root, filePath))
}
