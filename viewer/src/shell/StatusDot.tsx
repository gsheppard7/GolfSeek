export type AppMode = "oncourse" | "plan" | "shot" | "explore" | "shotlab" | "caddie" | "rounds" | "finder";

export const APP_MODES: { id: AppMode; label: string; ready: boolean }[] = [
  { id: "oncourse", label: "Caddie", ready: true },
  { id: "plan", label: "Hole Planner", ready: true },
  { id: "shot", label: "Shot Simulator", ready: true },
  { id: "finder", label: "Ball Finder (legacy)", ready: true },
  { id: "shotlab", label: "Shot Lab (legacy)", ready: true },
  { id: "caddie", label: "AI Caddie (legacy)", ready: true },
  { id: "rounds", label: "Round Simulator (legacy)", ready: true },
  { id: "explore", label: "Explore (legacy)", ready: true },
];

export function StatusDot({ state }: { state: "checking" | "online" | "offline" | "busy" }) {
  const label = {
    checking: "Checking simulation",
    online: "Simulation ready",
    offline: "Shot simulation is offline",
    busy: "Simulating",
  }[state];
  return (
    <span className={`status-dot status-dot--${state}`} title={label}>
      <span className="status-dot__mark" aria-hidden />
      <span className="status-dot__label">{label}</span>
    </span>
  );
}
