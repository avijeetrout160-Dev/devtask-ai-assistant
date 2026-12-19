export interface DemoTask {
  id: string;
  title: string;
  completed: boolean;
}

export function createDemoTask(title: string): DemoTask {
  return {
    id: crypto.randomUUID(),
    title: title.trim(),
    completed: false,
  };
}
