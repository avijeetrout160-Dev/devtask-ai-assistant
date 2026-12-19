export interface HealthStatus {
  status: "online";
}

export function getHealthStatus(): HealthStatus {
  return { status: "online" };
}
