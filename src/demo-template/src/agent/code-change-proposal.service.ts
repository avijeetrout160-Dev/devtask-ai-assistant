export interface ProposedChange {
  filePath: string;
  content: string;
}

export function createProposal(filePath: string, content: string): ProposedChange {
  if (!filePath.trim() || !content.trim()) {
    throw new Error("File path and proposed content are required.");
  }
  return { filePath: filePath.trim(), content };
}
