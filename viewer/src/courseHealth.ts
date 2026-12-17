import { fetchJson } from "./api";
import type { Manifest } from "./geo";

interface Health {
  ok: boolean;
  course_id: string;
  grid: { width: number; height: number; spacing_m: number };
}
export async function checkCourse(manifest: Manifest, signal: AbortSignal) {
  const health = await fetchJson<Health>("/api/health", { signal });
  if (signal.aborted) throw new DOMException("Course changed", "AbortError");
  const grid = health.grid;
  if (
    !health.ok ||
    manifest.course_id !== health.course_id ||
    grid.width !== manifest.width ||
    grid.height !== manifest.height ||
    grid.spacing_m !== manifest.spacing_m.x_east ||
    grid.spacing_m !== -manifest.spacing_m.y_north
  ) {
    throw new Error(
      "Course mismatch. Server uses " +
        health.course_id +
        " (" +
        grid.width +
        " × " +
        grid.height +
        "). Load the matching course or restart the server.",
    );
  }
}
