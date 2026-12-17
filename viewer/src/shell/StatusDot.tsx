export type AppMode = "explore" | "shotlab" | "caddie" | "rounds" | "finder" | "plan";

export const APP_MODES: { id: AppMode; label: string; ready: boolean }[] = [
  { id: "explore", label: "Explore", ready: true },
  { id: "shotlab", label: "Shot Lab", ready: true },
  { id: "caddie", label: "AI Caddie", ready: true },
  { id: "rounds", label: "Round Simulator", ready: true },
  { id: "plan", label: "Compare plans", ready: true },
  { id: "finder", label: "Ball Finder", ready: true },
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
      {label}
    </span>
  );
}
