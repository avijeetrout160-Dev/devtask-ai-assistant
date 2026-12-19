export function buildDemoPrompt(task: string): string {
  const value = task.trim();
  if (!value) throw new Error("Task prompt is required.");
  return `Review and implement: ${value}`;
}
