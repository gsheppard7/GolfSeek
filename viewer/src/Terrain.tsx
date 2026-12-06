import { useEffect, useMemo } from "react";
import { Canvas, type ThreeEvent, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  buildFeatureGeometry,
  parseFeatureCollection,
  SURFACE_COLORS,
  type ParsedFeaturePolygon,
} from "./features";
import { sampleGrid, type Manifest, type Sample } from "./geo";

function axisSamples(count: number, stride: number): number[] {
  const samples: number[] = [];
  for (let index = 0; index < count; index += stride) samples.push(index);
  if (samples[samples.length - 1] !== count - 1) samples.push(count - 1);
  return samples;
}

function buildGeometry(manifest: Manifest, elevation: Float32Array, mask: Uint8Array): THREE.BufferGeometry {
  const spacing = manifest.spacing_m.x_east;
  const stride = Math.max(1, Math.round(manifest.render_spacing_m / spacing));
  const cols = axisSamples(manifest.width, stride);
  const rows = axisSamples(manifest.height, stride);
  const positions = new Float32Array(cols.length * rows.length * 3);
  const uvs = new Float32Array(cols.length * rows.length * 2);
  const drawable = new Uint8Array(cols.length * rows.length);
  cols.forEach((col, cx) => {
    rows.forEach((row, ry) => {
      const vertex = ry * cols.length + cx;
      const cell = row * manifest.width + col;
      const known = mask[cell] === 1 && Number.isFinite(elevation[cell]);
      positions[vertex * 3] = col * spacing;
      positions[vertex * 3 + 1] = known ? elevation[cell] - manifest.base_elevation_m : 0;
      positions[vertex * 3 + 2] = row * spacing;
      uvs[vertex * 2] = (col + 0.5) / manifest.width;
      uvs[vertex * 2 + 1] = 1 - (row + 0.5) / manifest.height;
      drawable[vertex] = known ? 1 : 0;
    });
  });
  const indices: number[] = [];
  for (let ry = 0; ry < rows.length - 1; ry += 1) {
    for (let cx = 0; cx < cols.length - 1; cx += 1) {
      const i00 = ry * cols.length + cx;
      const i01 = i00 + 1;
      const i10 = i00 + cols.length;
      const i11 = i10 + 1;
      if (drawable[i00] && drawable[i01] && drawable[i10] && drawable[i11]) {
        indices.push(i00, i10, i01, i01, i10, i11);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function CameraRig({
  topDown,
  center,
}: {
  topDown: boolean;
  center: [number, number, number];
}) {
  const { camera, controls } = useThree();
  useEffect(() => {
    const [cx, , cz] = center;
    if (topDown) {
      camera.up.set(0, 0, -1);
      camera.position.set(cx, Math.max(cz, 800), cz);
    } else {
      camera.up.set(0, 1, 0);
      camera.position.set(cx + cz * 0.15, Math.max(cz * 0.45, 400), cz + cz * 0.85);
    }
    camera.lookAt(cx, 0, cz);
    const orbit = controls as { target: THREE.Vector3; update: () => void } | null;
    orbit?.target.set(cx, 0, cz);
    orbit?.update();
  }, [topDown, center, camera, controls]);
  return null;
}

function FeatureOverlayMeshes({
  manifest,
  elevation,
  mask,
  features,
}: {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  features: ParsedFeaturePolygon[];
}) {
  const items = useMemo(
    () =>
      features
        .map((feature) => {
          const geometry = buildFeatureGeometry(manifest, elevation, mask, feature);
          if (!geometry) return null;
          return {
            feature,
            geometry,
            color: SURFACE_COLORS[feature.canonicalClass],
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null),
    [manifest, elevation, mask, features],
  );
  if (!items.length) return null;
  return (
    <>
      {items.map(({ feature, geometry, color }) => (
        <mesh key={feature.id} geometry={geometry} renderOrder={10}>
          <meshBasicMaterial
            color={color}
            transparent
            opacity={0.72}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
    </>
  );
}

export function TerrainView({
  manifest,
  elevation,
  mask,
  texture,
  exaggeration,
  topDown,
  featuresGeoJson,
  onSample,
}: {
  manifest: Manifest;
  elevation: Float32Array;
  mask: Uint8Array;
  texture: THREE.Texture;
  exaggeration: number;
  topDown: boolean;
  featuresGeoJson: unknown | null;
  onSample: (sample: Sample, meshElevation: number) => void;
}) {
  const geometry = useMemo(
    () => buildGeometry(manifest, elevation, mask),
    [manifest, elevation, mask],
  );
  const center = useMemo<[number, number, number]>(() => {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box) return [0, 0, 0];
    return [(box.min.x + box.max.x) / 2, 0, (box.min.z + box.max.z) / 2];
  }, [geometry]);
  const featurePolygons = useMemo(
    () => (featuresGeoJson ? parseFeatureCollection(manifest, featuresGeoJson) : []),
    [manifest, featuresGeoJson],
  );

  function handleClick(event: ThreeEvent<MouseEvent>) {
    event.stopPropagation();
    const sample = sampleGrid(manifest, elevation, mask, event.point.x, event.point.z);
    const meshElevation = event.point.y / exaggeration + manifest.base_elevation_m;
    onSample(sample, meshElevation);
  }

  return (
    <Canvas camera={{ fov: 42, near: 0.5, far: 30000, position: [center[0], 800, center[2] + 800] }}>
      <color attach="background" args={["#14181c"]} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[-0.6, 1.1, -0.45]} intensity={1.25} />
      <CameraRig topDown={topDown} center={center} />
      <OrbitControls makeDefault enableDamping maxPolarAngle={Math.PI / 2 - 0.04} />
      <group scale={[1, exaggeration, 1]}>
        <mesh geometry={geometry} onClick={handleClick}>
          <meshStandardMaterial map={texture} roughness={1} metalness={0} />
        </mesh>
        <FeatureOverlayMeshes
          manifest={manifest}
          elevation={elevation}
          mask={mask}
          features={featurePolygons}
        />
      </group>
      <mesh position={[center[0], 40, -50]} rotation={[-Math.PI / 2, 0, 0]}>
        <coneGeometry args={[14, 48, 10]} />
        <meshBasicMaterial color="#f0d48a" />
      </mesh>
    </Canvas>
  );
}
