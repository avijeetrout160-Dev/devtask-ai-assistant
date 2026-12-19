export function validateWorkspacePath(relativePath: string): boolean {
  return !relativePath.includes("..") &&
    !relativePath.startsWith(".") &&
    !relativePath.includes("\\");
}
