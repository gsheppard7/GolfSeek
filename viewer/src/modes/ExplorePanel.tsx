export function ExplorePanel({
  topDown,
  onTopDown,
  onIsometric,
  onFitHole,
  onFitCourse,
  onFlyover,
  overlayOpacity,
  onOverlayOpacity,
  layer,
  onLayer,
  incomplete,
}: {
  topDown: boolean;
  onTopDown: () => void;
  onIsometric: () => void;
  onFitHole: () => void;
  onFitCourse: () => void;
  onFlyover: () => void;
  overlayOpacity: number;
  onOverlayOpacity: (value: number) => void;
  layer: "ortho" | "hillshade";
  onLayer: () => void;
  incomplete: string | null;
}) {
  return (
    <section className="mode-panel">
      <h2>Explore</h2>
      {incomplete && <p className="warn">{incomplete}</p>}
      <div className="controls">
        <button type="button" onClick={onTopDown}>
          {topDown ? "Oblique" : "Top down"}
        </button>
        <button type="button" onClick={onIsometric}>
          Isometric
        </button>
        <button type="button" onClick={onFitHole}>
          Fit hole
        </button>
        <button type="button" onClick={onFitCourse}>
          Fit course
        </button>
        <button type="button" onClick={onFlyover}>
          Flyover
        </button>
        <button type="button" onClick={onLayer}>
          {layer === "ortho" ? "Hillshade" : "Photo"}
        </button>
      </div>
      <label>
        Overlay {overlayOpacity.toFixed(2)}
        <input type="range" min={0.05} max={0.8} step={0.05} value={overlayOpacity} onChange={(event) => onOverlayOpacity(Number(event.target.value))} />
      </label>
      <p className="note">Drag to look around. The photo stays visible under the hole colors.</p>
    </section>
  );
}

export function UnavailableMode({ title, detail }: { title: string; detail: string }) {
  return (
    <section className="mode-panel">
      <h2>{title}</h2>
      <p className="warn">Not yet implemented.</p>
      <p className="note">{detail}</p>
    </section>
  );
}
