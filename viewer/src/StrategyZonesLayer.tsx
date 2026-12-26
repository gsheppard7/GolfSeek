import { Html, Line } from "@react-three/drei";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type { Grid } from "./DecisionMap";
import type { XY } from "./outcomes";
import { localGroundYOffset } from "./shot";
import {
  drape,
  pinDistanceText,
  zoneHatch,
  zoneOutlines,
  zoneStyle,
  zoneTriangles,
  type StrategyZone,
  type ZoneScene,
} from "./strategyZones";

function ZoneShape({
  zone,
  grid,
  selected,
  onChoose,
}: {
  zone: StrategyZone;
  grid: Grid;
  selected: boolean;
  onChoose: () => void;
}) {
  const { manifest, elevation, mask } = grid;
  const style = zoneStyle(zone);
  const { geometry, outlines, hatch, marker } = useMemo(() => {
    // Heights come from the analysis grid, not the coarser drawn terrain.
    const ground = (p: XY) => localGroundYOffset(manifest, elevation, mask, p.x, p.z);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(drape(zoneTriangles(zone.polygons), ground, 0.5).flat(), 3),
    );
    return {
      geometry,
      outlines: zoneOutlines(zone.polygons).map((ring) => drape(ring, ground, 0.6)),
      hatch: zoneStyle(zone).hatched ? drape(zoneHatch(zone.polygons), ground, 0.55) : [],
      marker: drape([zone.point], ground, 1)[0],
    };
  }, [zone, manifest, elevation, mask]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  // Terrain clicks pick zones by coordinates in App, so these meshes need no handler.
  return (
    <>
      <mesh geometry={geometry} renderOrder={selected ? 13 : 12}>
        <meshBasicMaterial
          color={style.color}
          side={THREE.DoubleSide}
          transparent
          opacity={selected ? 0.5 : 0.28}
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
      {hatch.length > 1 && (
        <Line
          segments
          points={hatch}
          color={style.color}
          transparent
          opacity={selected ? 1 : 0.7}
          lineWidth={1.4}
          depthTest={false}
          renderOrder={14}
        />
      )}
      {outlines.map((points, i) => (
        <Line
          key={i}
          points={points}
          color={selected ? "#ffffff" : style.color}
          transparent
          lineWidth={selected ? 4 : 2}
          dashed={style.dashed}
          dashSize={2.5}
          gapSize={1.8}
          depthTest={false}
          renderOrder={selected ? 16 : 15}
        />
      ))}
      <Html position={marker} center zIndexRange={selected ? [24, 23] : [22, 10]}>
        <button
          className="zone-marker"
          data-zone={zone.id}
          style={{ borderColor: style.color, color: style.color, borderStyle: style.dashed ? "dashed" : "solid" }}
          aria-pressed={selected}
          aria-label={`${zone.group === "best" ? "Best" : "Avoid"} ${zone.rank}. ${zone.title}. ${pinDistanceText(zone)}.${zone.lowConfidence ? " Low confidence." : ""}`}
          onClick={onChoose}
        >
          {style.label}
        </button>
      </Html>
    </>
  );
}

export function StrategyZonesLayer({ scene, grid }: { scene: ZoneScene; grid: Grid }) {
  return (
    <>
      {scene.zones.map((zone) => (
        <ZoneShape
          key={zone.id}
          zone={zone}
          grid={grid}
          selected={scene.selected === zone.id}
          onChoose={() => scene.choose(zone.id)}
        />
      ))}
    </>
  );
}
