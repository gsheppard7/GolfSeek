import { Html, Line } from "@react-three/drei";
import { useMemo } from "react";
import type { Manifest, Sample } from "./geo";
import { buildRoundMapMarkerLayout } from "./roundMapMarkers";

function RoundMapPin({
  point,
  color,
  radiusM,
}: {
  point: { xEast: number; zSouth: number; groundY: number };
  color: string;
  radiusM: number;
}) {
  return (
    <mesh position={[point.xEast, point.groundY, point.zSouth]} renderOrder={18}>
      <sphereGeometry args={[radiusM, 12, 12]} />
      <meshBasicMaterial color={color} depthTest={false} transparent opacity={0.95} />
    </mesh>
  );
}

export function RoundMapMarkers({
  manifest,
  elevation,
  mask,
  start,
  aim,
  distanceM,
  pin,
}: {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  start: Sample | null;
  aim: Sample | null;
  distanceM: number | null;
  pin: Sample | null;
}) {
  const layout = useMemo(
    () => buildRoundMapMarkerLayout(start, aim, distanceM, manifest, elevation, mask),
    [start, aim, distanceM, manifest, elevation, mask],
  );
  const pinPoint = useMemo(() => {
    if (!pin) return null;
    return buildRoundMapMarkerLayout(pin, null, null, manifest, elevation, mask).start;
  }, [pin, manifest, elevation, mask]);

  if (!layout.start && !pinPoint) return null;

  return (
    <group renderOrder={17}>
      {layout.line && layout.line.length >= 2 && (
        <Line
          points={layout.line}
          color="#d4e8ff"
          lineWidth={1.5}
          transparent
          opacity={0.85}
          depthTest={false}
          renderOrder={17}
        />
      )}
      {layout.start && <RoundMapPin point={layout.start} color="#5ad67a" radiusM={2.2} />}
      {layout.aim && <RoundMapPin point={layout.aim} color="#5ab0ff" radiusM={2.2} />}
      {pinPoint && <RoundMapPin point={pinPoint} color="#f2f2f2" radiusM={1.4} />}
      {layout.distanceLabel && (
        <Html position={layout.distanceLabel.position} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
          <span className="round-map-label">{layout.distanceLabel.text}</span>
        </Html>
      )}
    </group>
  );
}