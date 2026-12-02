// Whether a path is, or sits inside, a folder the person asked Stow to leave alone. Rust checks the same before anything moves.
export function isLeftAlone(filePath: string, leftAlone: readonly string[]): boolean {
  if (!filePath) return false
  return leftAlone.some((root) => filePath === root || filePath.startsWith(root.endsWith('/') ? root : `${root}/`))
}
