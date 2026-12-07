import { describe, expect, it } from "vitest";
import { ApiError, readJson, SHOT_SIMULATION_OFFLINE } from "./api";

describe("readJson", () => {
  it("does not parse an empty error body as JSON", async () => {
    const response = new Response("", { status: 502, statusText: "Bad Gateway" });
    await expect(readJson(response)).rejects.toMatchObject({
      message: SHOT_SIMULATION_OFFLINE,
      code: "offline",
    });
  });

  it("does not parse a non-JSON error body", async () => {
    const response = new Response("proxy error", { status: 500, headers: { "Content-Type": "text/plain" } });
    await expect(readJson(response)).rejects.toBeInstanceOf(ApiError);
    await expect(readJson(new Response("<html></html>", { status: 502 }))).rejects.toMatchObject({
      code: "offline",
    });
  });

  it("returns structured error messages from JSON bodies", async () => {
    const response = new Response(JSON.stringify({ error: "missing easting", code: "invalid_input", message: "missing easting" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
    await expect(readJson(response)).rejects.toMatchObject({
      message: "missing easting",
      code: "invalid_input",
    });
  });

  it("returns a parsed success body", async () => {
    const response = new Response(JSON.stringify({ ok: true, course_id: "sand-ridge" }), { status: 200 });
    await expect(readJson(response)).resolves.toEqual({ ok: true, course_id: "sand-ridge" });
  });
});
