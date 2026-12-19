export interface DemoTaskPlan {
  summary: string;
  subtasks: Array<{ title: string; description: string }>;
}

export function createTaskPlan(title: string): DemoTaskPlan {
  const task = title.trim();
  if (!task) throw new Error("A task title is required.");
  return {
    summary: `Implementation plan for ${task}`,
    subtasks: [
      { title: "Implement", description: "Add the requested behavior." },
      { title: "Test", description: "Add focused unit coverage." },
    ],
  };
}
