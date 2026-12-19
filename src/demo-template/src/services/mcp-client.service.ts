export interface ToolConnection {
  name: string;
  connected: boolean;
}

export function createToolConnection(name: string): ToolConnection {
  if (!name.trim()) throw new Error("MCP tool name is required.");
  return { name: name.trim(), connected: true };
}
