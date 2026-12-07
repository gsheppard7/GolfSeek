import { Html, Line } from "@react-three/drei";
import { useMemo } from "react";
import type { Manifest } from "./geo";
import { buildStoredTeeShotMarkerLayout, type StoredTeeShotRecord } from "./teeShot";

function Pin({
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

export function StoredTeeShotMarkers({
  manifest,
  elevation,
  mask,
  record,
}: {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  record: StoredTeeShotRecord;
}) {
  const layout = useMemo(
    () => buildStoredTeeShotMarkerLayout(record, manifest, elevation, mask),
    [record, manifest, elevation, mask],
  );

  return (
    <group renderOrder={16}>
      {layout.line && (
        <Line
          points={layout.line}
          color="#9be7b0"
          lineWidth={1.25}
          transparent
          opacity={0.9}
          depthTest={false}
          renderOrder={16}
        />
      )}
      <Pin point={layout.tee} color="#2ecc71" radiusM={2.6} />
      <Pin point={layout.aim} color="#3498db" radiusM={2.2} />
      {layout.distanceLabel && (
        <Html position={layout.distanceLabel.position} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
          <span className="round-map-label">{layout.distanceLabel.text}</span>
        </Html>
      )}
    </group>
  );
}