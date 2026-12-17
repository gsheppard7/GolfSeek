import { Dots } from "./DecisionMap";
import { Html, Line } from "@react-three/drei";
import { useMemo } from "react";
import type { Manifest } from "./geo";
import {
  applyTerrainHeights,
  buildShotPathPoints,
  localGroundYOffset,
  metersToYards,
  visibleRestBands,
  type HoleShotCloud,
  type HoleShotResult,
  type ShotRegion,
} from "./shot";

function RegionRing({
  region,
  manifest,
  elevation,
  mask,
  color,
  showLabel,
}: {
  showLabel: boolean;
  region: ShotRegion;
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  color: string;
}) {
  const points = region.points.map((point) => {
    const y = localGroundYOffset(manifest, elevation, mask, point.x, point.z) + 0.4;
    return [point.x, y, point.z] as [number, number, number];
  });
  if (points.length < 3) return null;
  points.push(points[0]);
  const labelY =
    !showLabel || region.label_x == null || region.label_z == null
      ? null
      : localGroundYOffset(manifest, elevation, mask, region.label_x, region.label_z) + 2;
  return (
    <group>
      <Line points={points} color={color} lineWidth={2} transparent opacity={0.9} depthTest={false} />
      {region.label && labelY != null && region.label_x != null && region.label_z != null && (
        <Html
          position={[region.label_x, labelY, region.label_z]}
          center
          zIndexRange={[20, 0]}
          style={{ pointerEvents: "none" }}
        >
          <span className="shot-label">{region.label}</span>
        </Html>
      )}
    </group>
  );
}

function ContainmentDisk({
  centerX,
  centerZ,
  radiusM,
  manifest,
  elevation,
  mask,
  color,
  opacity,
}: {
  centerX: number;
  centerZ: number;
  radiusM: number;
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  color: string;
  opacity: number;
}) {
  const y = localGroundYOffset(manifest, elevation, mask, centerX, centerZ) + 0.25;
  if (radiusM <= 0) return null;
  return (
    <mesh position={[centerX, y, centerZ]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={14}>
      <ringGeometry args={[radiusM * 0.92, radiusM, 48]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthTest={false} depthWrite={false} />
    </mesh>
  );
}

interface OverlayGrid {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
}

function ShotTrace({
  manifest,
  elevation,
  mask,
  shot,
  landingNote,
}: OverlayGrid & { shot: HoleShotResult; landingNote?: string | null }) {
  const linePoints = useMemo(() => {
    const pathPoints = buildShotPathPoints(shot);
    if (shot.trajectory && shot.trajectory.length > 1) {
      return pathPoints.map((point) => [point.x, point.y, point.z] as [number, number, number]);
    }
    const heights = applyTerrainHeights(manifest, elevation, mask, pathPoints);
    return pathPoints.map((point, index) => [point.x, heights[index], point.z] as [number, number, number]);
  }, [manifest, elevation, mask, shot]);

  const label = useMemo(() => {
    const mid = Math.floor(linePoints.length / 3);
    const point = linePoints[mid] ?? linePoints[0];
    if (!point) return null;
    return {
      position: point,
      text: `${Math.round(metersToYards(shot.carry_m))} yd carry`,
    };
  }, [linePoints, shot.carry_m]);

  const restY = localGroundYOffset(manifest, elevation, mask, shot.rest.local_x_m, shot.rest.local_z_m) + 0.5;

  return (
    <>
      {!shot.endpointOnly && (
        <Line
          points={linePoints}
          color="#f26b5b"
          lineWidth={2}
          depthTest={false}
          transparent
          opacity={0.95}
          renderOrder={13}
        />
      )}
      {label && !landingNote && (
        <Html position={label.position} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
          <span className="shot-label">{label.text}</span>
        </Html>
      )}
      {landingNote && (
        <Html
          position={[shot.rest.local_x_m, restY + 2, shot.rest.local_z_m]}
          center
          zIndexRange={[20, 0]}
          style={{ pointerEvents: "none" }}
        >
          <span className="shot-label">{landingNote}</span>
        </Html>
      )}
      <mesh position={[shot.rest.local_x_m, restY, shot.rest.local_z_m]} renderOrder={15}>
        <sphereGeometry args={[2.8, 12, 12]} />
        <meshBasicMaterial color="#ff3b30" depthTest={false} transparent opacity={0.95} />
      </mesh>
    </>
  );
}

export function ShotOverlay({
  manifest,
  elevation,
  mask,
  shot,
  cloud,
  showDots,
  landingNote,
  onPickRest,
}: OverlayGrid & {
  shot: HoleShotResult | null;
  cloud: HoleShotCloud | null;
  showDots: boolean;
  landingNote?: string | null;
  onPickRest?: (index: number) => void;
}) {
  const modeColors50 = ["#88e0ff", "#ffc857"];
  const modeColors90 = ["#3fb8d4", "#e89b2d"];

  return (
    <group renderOrder={12}>
      {shot && (
        <ShotTrace manifest={manifest} elevation={elevation} mask={mask} shot={shot} landingNote={landingNote} />
      )}
      {cloud &&
        cloud.modes.map((mode) => (
          <group key={`mode-${mode.mode_index}`}>
            <ContainmentDisk
              centerX={mode.disk_containing_50.center_local_x_m}
              centerZ={mode.disk_containing_50.center_local_z_m}
              radiusM={mode.disk_containing_50.radius_m}
              manifest={manifest}
              elevation={elevation}
              mask={mask}
              color={modeColors50[mode.mode_index % modeColors50.length]}
              opacity={0.35}
            />
            <Html
              position={[
                mode.disk_containing_50.center_local_x_m,
                localGroundYOffset(
                  manifest,
                  elevation,
                  mask,
                  mode.disk_containing_50.center_local_x_m,
                  mode.disk_containing_50.center_local_z_m,
                ) + 2,
                mode.disk_containing_50.center_local_z_m,
              ]}
              center
              zIndexRange={[20, 0]}
              style={{ pointerEvents: "none" }}
            >
              <span className="shot-label">50%</span>
            </Html>
            <ContainmentDisk
              centerX={mode.disk_containing_90.center_local_x_m}
              centerZ={mode.disk_containing_90.center_local_z_m}
              radiusM={mode.disk_containing_90.radius_m}
              manifest={manifest}
              elevation={elevation}
              mask={mask}
              color={modeColors90[mode.mode_index % modeColors90.length]}
              opacity={0.55}
            />
            <Html
              position={[
                mode.disk_containing_90.center_local_x_m,
                localGroundYOffset(
                  manifest,
                  elevation,
                  mask,
                  mode.disk_containing_90.center_local_x_m,
                  mode.disk_containing_90.center_local_z_m,
                ) + 2,
                mode.disk_containing_90.center_local_z_m,
              ]}
              center
              zIndexRange={[20, 0]}
              style={{ pointerEvents: "none" }}
            >
              <span className="shot-label">90%</span>
            </Html>
          </group>
        ))}
      {shot &&
        visibleRestBands(cloud).map(({ key, region, color }) => (
          <RegionRing
            key={key}
            region={region}
            manifest={manifest}
            elevation={elevation}
            mask={mask}
            color={color}
            showLabel={shot != null}
          />
        ))}
      {shot &&
        cloud?.sample_trajectories
          ?.slice(0, 12)
          .map((trajectory, index) => (
            <Line
              key={`sample-${index}`}
              points={trajectory.map((point) => [point.x, point.y, point.z] as [number, number, number])}
              color="#d7e4ff"
              lineWidth={1}
              transparent
              opacity={0.35}
              depthTest={false}
            />
          ))}
      {showDots && cloud && <Dots cloud={cloud} grid={{ manifest, elevation, mask }} onPick={onPickRest} />}
    </group>
  );
}
