import { Html, Line } from "@react-three/drei";
import { useMemo } from "react";
import * as THREE from "three";
import type { Manifest } from "./geo";
import {
  applyTerrainHeights,
  buildShotPathPoints,
  localGroundYOffset,
  metersToYards,
  type HoleShotCloud,
  type HoleShotResult,
} from "./shot";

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

export function ShotOverlay({
  manifest,
  elevation,
  mask,
  shot,
  cloud,
}: {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  shot: HoleShotResult;
  cloud: HoleShotCloud | null;
}) {
  const linePoints = useMemo(() => {
    const pathPoints = buildShotPathPoints(shot);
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

  const restY =
    localGroundYOffset(manifest, elevation, mask, shot.rest.local_x_m, shot.rest.local_z_m) + 0.5;

  const cloudGeometry = useMemo(() => {
    if (!cloud || !cloud.resting_local_x_m.length) return null;
    const count = cloud.resting_local_x_m.length;
    const geometry = new THREE.SphereGeometry(1.2, 6, 6);
    return { geometry, count };
  }, [cloud]);

  const cloudMatrices = useMemo(() => {
    if (!cloud || !cloud.resting_local_x_m.length) return null;
    const matrices: THREE.Matrix4[] = [];
    for (let index = 0; index < cloud.resting_local_x_m.length; index += 1) {
      const x = cloud.resting_local_x_m[index];
      const z = cloud.resting_local_z_m[index];
      const y = localGroundYOffset(manifest, elevation, mask, x, z) + 0.2;
      const matrix = new THREE.Matrix4();
      matrix.setPosition(x, y, z);
      matrices.push(matrix);
    }
    return matrices;
  }, [cloud, manifest, elevation, mask]);

  const modeColors50 = ["#88e0ff", "#ffc857"];
  const modeColors90 = ["#3fb8d4", "#e89b2d"];

  return (
    <group renderOrder={12}>
      <Line
        points={linePoints}
        color="#f26b5b"
        lineWidth={2}
        depthTest={false}
        transparent
        opacity={0.95}
        renderOrder={13}
      />
      {label && (
        <Html position={label.position} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
          <span className="shot-label">{label.text}</span>
        </Html>
      )}
      <mesh position={[shot.rest.local_x_m, restY, shot.rest.local_z_m]} renderOrder={15}>
        <sphereGeometry args={[2.8, 12, 12]} />
        <meshBasicMaterial color="#ff3b30" depthTest={false} transparent opacity={0.95} />
      </mesh>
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
      {cloudGeometry && cloudMatrices && (
        <group>
          {cloudMatrices.map((matrix, index) => (
            <mesh key={index} geometry={cloudGeometry.geometry} matrix={matrix} matrixAutoUpdate={false} renderOrder={11}>
              <meshBasicMaterial color="#b8c7ff" transparent opacity={0.55} depthTest={false} depthWrite={false} />
            </mesh>
          ))}
        </group>
      )}
    </group>
  );
}