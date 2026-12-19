export interface ApplicationRecord {
  filePath: string;
  originalContent: string;
  appliedContent: string;
}

export function createApplicationRecord(
  filePath: string,
  originalContent: string,
  appliedContent: string,
): ApplicationRecord {
  return { filePath, originalContent, appliedContent };
}
