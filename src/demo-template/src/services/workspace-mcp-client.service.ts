export function isWorkspaceFileAllowed(filePath: string): boolean {
  return filePath.startsWith("src/") ||
    filePath.startsWith("frontend/");
}
