const DEFAULT_API_URL =
  typeof window !== "undefined" && window.location.hostname === "localhost"
    ? "http://localhost:4000"
    : "";

export const API_URL = (
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  DEFAULT_API_URL
).replace(/\/$/, "");

export function getDemoSessionId(): string {
  if (typeof window === "undefined") return "";
  const key = "devtask-demo-session-id";
  let sessionId = window.localStorage.getItem(key);
  if (!sessionId) {
    sessionId = crypto.randomUUID();
    window.localStorage.setItem(key, sessionId);
  }
  return sessionId;
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = 120_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "x-demo-session-id": getDemoSessionId(),
        ...init.headers,
      },
      signal: controller.signal,
    });
  } catch {
    if (controller.signal.aborted) {
      throw new Error(`Backend request timed out after ${timeoutMs / 1000} seconds.`);
    }
    throw new Error("Unable to reach the DevTask AI backend.");
  } finally {
    clearTimeout(timer);
  }
}
