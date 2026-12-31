export class ApiError extends Error {
  code: string;
  status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export const SHOT_SIMULATION_OFFLINE = "Shot simulation is offline.";

/** Parse a fetch body without calling Response.json on an empty or non-JSON payload. */
export async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text.trim()) {
    throw new ApiError(
      response.ok ? "The shot server returned an empty response." : SHOT_SIMULATION_OFFLINE,
      response.ok ? "empty" : "offline",
      response.status,
    );
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new ApiError(
      response.ok ? "The shot server returned an unreadable response." : SHOT_SIMULATION_OFFLINE,
      response.ok ? "invalid_json" : "offline",
      response.status,
    );
  }
  if (!response.ok) {
    const record = (payload ?? {}) as { message?: unknown; error?: unknown; code?: unknown };
    const message =
      typeof record.message === "string"
        ? record.message
        : typeof record.error === "string"
          ? record.error
          : `Request failed (${response.status})`;
    const code = typeof record.code === "string" ? record.code : "request_failed";
    throw new ApiError(message, code, response.status);
  }
  return payload as T;
}

export async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    init?.signal?.throwIfAborted();
    response = await fetch(path, init);
  } catch (reason) {
    init?.signal?.throwIfAborted();
    if (reason instanceof DOMException && reason.name === "AbortError") throw reason;
    throw new ApiError(SHOT_SIMULATION_OFFLINE, "offline", 0);
  }
  const result = await readJson<T>(response);
  init?.signal?.throwIfAborted();
  return result;
}
