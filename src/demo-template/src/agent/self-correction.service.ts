export function createCorrectionSummary(failure: string): string {
  const value = failure.trim();
  if (!value) throw new Error("Validation failure details are required.");
  return `Review the root cause of: ${value}`;
}
