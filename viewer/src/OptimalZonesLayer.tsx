import { Html, Line } from "@react-three/drei";
import { useMemo } from "react";
import * as THREE from "three";
import type { Grid } from "./DecisionMap";
import type { OptimalTargetZone, OptimalZonesResponse } from "./plannerApi";
import { localGroundYOffset } from "./shot";

function ground(grid: Grid, x: number, z: number) {
  return localGroundYOffset(grid.manifest, grid.elevation, grid.mask, x, z);
}

function ZoneMesh({
  zone,
  grid,
  onSelect,
}: {
  zone: OptimalTargetZone;
  grid: Grid;
  onSelect?: (zone: OptimalTargetZone) => void;
}) {
  const isInnerPin = zone.kind === "pin_inner";
  const lift = isInnerPin ? 0.52 : zone.kind === "approach" ? 0.46 : zone.kind === "go_for_it" ? 0.42 : 0.36;

  const built = useMemo(() => {
    return zone.polygons.map((poly) => {
      const outer = poly.outer;
      const contour = outer.map((p) => new THREE.Vector2(p.x, p.z));
      const holes = (poly.holes ?? []).map((h) => h.map((p) => new THREE.Vector2(p.x, p.z)));
      const allPts = [...outer, ...(poly.holes ?? []).flat()];
      const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
      const positions: number[] = [];
      for (const [a, b, c] of faces) {
        const pa = allPts[a];
        const pb = allPts[b];
        const pc = allPts[c];
        if (!pa || !pb || !pc) continue;
        positions.push(
          pa.x, ground(grid, pa.x, pa.z) + lift, pa.z,
          pb.x, ground(grid, pb.x, pb.z) + lift, pb.z,
          pc.x, ground(grid, pc.x, pc.z) + lift, pc.z,
        );
      }
      const borderPts: [number, number, number][] = [
        ...outer.map((p) => [p.x, ground(grid, p.x, p.z) + lift + 0.08, p.z] as [number, number, number]),
        [outer[0].x, ground(grid, outer[0].x, outer[0].z) + lift + 0.08, outer[0].z],
      ];
      return { positions: new Float32Array(positions), borderPts };
    });
  }, [zone, grid, lift]);

  const labelY = ground(grid, zone.center_xz.x, zone.center_xz.z) + lift + 0.9;
  const fillOpacity = isInnerPin ? 0.22 : zone.kind === "approach" ? 0.42 : zone.kind === "go_for_it" ? 0.36 : 0.34;

  return (
    <group>
      {built.map((part, idx) => (
        <group key={idx}>
          {part.positions.length > 0 && (
            <mesh
              renderOrder={isInnerPin ? 14 : 11}
              onClick={
                onSelect
                  ? (e) => {
                      e.stopPropagation();
                      onSelect(zone);
                    }
                  : undefined
              }
            >
              <bufferGeometry>
                <bufferAttribute attach="attributes-position" args={[part.positions, 3]} />
              </bufferGeometry>
              <meshBasicMaterial
                color={zone.color}
                transparent
                opacity={fillOpacity}
                side={THREE.DoubleSide}
                depthTest={false}
                depthWrite={false}
              />
            </mesh>
          )}
          <Line
            points={part.borderPts}
            color={zone.color}
            dashed={zone.dashed}
            dashSize={isInnerPin ? 0.8 : 2.0}
            gapSize={isInnerPin ? 0.6 : 1.2}
            lineWidth={isInnerPin ? 1.5 : 2.5}
            transparent
            opacity={isInnerPin ? 0.85 : 0.98}
            depthTest={false}
            renderOrder={15}
          />
        </group>
      ))}
      {!isInnerPin && (
        <Html
          position={[zone.center_xz.x, labelY, zone.center_xz.z]}
          center
          zIndexRange={[24, 18]}
          style={{ pointerEvents: "none" }}
        >
          <span
            className="optimal-zone-tag"
            style={{ borderColor: zone.color, color: zone.color }}
          >
            <strong>
              {zone.kind === "club_plan"
                ? zone.slot === "plan_a"
                  ? "Plan A"
                  : "Plan B"
                : zone.kind === "tee"
                  ? "Tee"
                  : zone.kind === "layup"
                    ? zone.slot === "plan_a"
                      ? "A Layup"
                      : zone.slot === "plan_b"
                        ? "B Layup"
                        : "Layup"
                    : zone.kind === "go_for_it"
                      ? "Go for it"
                      : "10–15 ft"}
            </strong>
            {zone.club_name
              ? zone.kind === "layup"
                ? ` · Hit ${zone.club_name} (${Math.round(zone.distance_from_origin_yd)} yd)`
                : ` · ${zone.club_name}`
              : ""}
          </span>
        </Html>
      )}
      {zone.aim_point_xz && (
        <Html
          position={[
            zone.aim_point_xz.x,
            ground(grid, zone.aim_point_xz.x, zone.aim_point_xz.z) + lift + 0.35,
            zone.aim_point_xz.z,
          ]}
          center
          zIndexRange={[28, 25]}
          style={{ pointerEvents: "none" }}
        >
          <span
            className="aim-crosshair"
            title={`Aim point for ${zone.club_name ?? zone.label}`}
            style={{ borderColor: zone.color, color: zone.color }}
          >
            ⊕
          </span>
        </Html>
      )}
    </group>
  );
}

export function OptimalZonesLayer({
  data,
  grid,
  onSelectZone,
}: {
  data: OptimalZonesResponse;
  grid: Grid;
  onSelectZone?: (zone: OptimalTargetZone) => void;
}) {
  return (
    <group>
      {data.routes.map((route) => {
        if (route.points_xz.length < 2) return null;
        const pts = route.points_xz.map(
          (p) => [p.x, ground(grid, p.x, p.z) + 0.72, p.z] as [number, number, number],
        );
        return (
          <Line
            key={route.id}
            points={pts}
            color={route.color}
            dashed={route.dashed}
            dashSize={3.2}
            gapSize={2.0}
            lineWidth={2.4}
            transparent
            opacity={0.85}
            depthTest={false}
            renderOrder={16}
          />
        );
      })}
      {data.zones.map((zone) => (
        <ZoneMesh key={zone.id} zone={zone} grid={grid} onSelect={onSelectZone} />
      ))}
    </group>
  );
}
