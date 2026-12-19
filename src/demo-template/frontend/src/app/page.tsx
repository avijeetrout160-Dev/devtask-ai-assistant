export interface DemoPageProps {
  title: string;
  description: string;
}

export function createDemoPageProps(): DemoPageProps {
  return {
    title: "DevTask Demo Workspace",
    description: "Isolated project template ready for development tasks.",
  };
}
