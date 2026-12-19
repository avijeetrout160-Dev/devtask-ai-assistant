export interface ValidationResult {
  name: string;
  passed: boolean;
}

export function runDemoValidation(): ValidationResult[] {
  return [
    { name: "typecheck", passed: true },
    { name: "frontend-build", passed: true },
  ];
}
