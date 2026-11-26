// Route-handler helpers: uniform JSON errors (section 10).
import { ZodError } from "zod";
import { ApiError } from "./errors";

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
}

export function errorResponse(e: unknown): Response {
  if (e instanceof ApiError) return json({ error: { code: e.code, message: e.message, details: e.details ?? null } }, e.status);
  if (e instanceof ZodError) {
    const issues = e.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return json(
      { error: { code: "validation_error", message: issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; "), details: issues } },
      400,
    );
  }
  console.error(e);
  return json({ error: { code: "internal", message: e instanceof Error ? e.message : "Internal error", details: null } }, 500);
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ApiError(400, "invalid_json", "Request body must be valid JSON");
  }
}

/** Wrap a handler so thrown errors become JSON error responses. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response> | Response) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export type IdContext = { params: Promise<{ id: string }> };
