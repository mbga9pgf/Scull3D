import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface TreeGeometryPair {
  trunkGeom: THREE.BufferGeometry;
  foliageGeom: THREE.BufferGeometry;
}

/**
 * Normalize geometry to non-indexed with position, normal, and vertex color attributes
 * so mergeGeometries succeeds cleanly.
 * When smooth=true, computes smooth vertex normals BEFORE converting to non-indexed so
 * rounded trunks, broadleaf canopies, and shrubs shade organically without harsh facets!
 */
function prepareColoredGeometry(
  raw: THREE.BufferGeometry,
  colorFn: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => [number, number, number],
  smooth = true
): THREE.BufferGeometry {
  const src = raw.clone();
  if (smooth) {
    src.computeVertexNormals();
  }
  const g = src.index ? src.toNonIndexed() : src;
  if (g !== src) src.dispose();
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (!smooth) {
    g.computeVertexNormals();
  }

  const pos = g.attributes.position;
  const norm = g.attributes.normal;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const [r, gr, b] = colorFn(
      pos.getX(i),
      pos.getY(i),
      pos.getZ(i),
      norm.getX(i),
      norm.getY(i),
      norm.getZ(i)
    );
    colors[i * 3] = r;
    colors[i * 3 + 1] = gr;
    colors[i * 3 + 2] = b;
  }

  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/**
 * Species 1: Sculpted 5-Tier Alpine Spruce / Douglas Fir (GTX 1650 optimized ~125 tris/tree)
 * - Smooth flared bark trunk reaching into the crown.
 * - 5 tightly overlapping, golden-angle-rotated ruffled bough whorls with drooping outer
 *   fronds and baked ambient-occlusion vertex shading (deep inner pine -> sunlit tips).
 */
export function createAlpineSpruceGeometries(): TreeGeometryPair {
  const trunkParts: THREE.BufferGeometry[] = [];

  const rootFlare = new THREE.CylinderGeometry(0.28, 0.48, 0.95, 7, 1);
  rootFlare.translate(0, 0.475, 0);
  trunkParts.push(
    prepareColoredGeometry(
      rootFlare,
      (_x, y) => {
        const t = THREE.MathUtils.clamp(y / 0.95, 0, 1);
        const shade = 0.65 + t * 0.25;
        return [shade, shade * 0.94, shade * 0.88];
      },
      true
    )
  );
  rootFlare.dispose();

  const mainTrunk = new THREE.CylinderGeometry(0.11, 0.29, 5.4, 7, 1);
  mainTrunk.translate(0, 3.2, 0);
  trunkParts.push(
    prepareColoredGeometry(
      mainTrunk,
      (_x, y) => {
        const t = THREE.MathUtils.clamp(y / 6.0, 0, 1);
        const shade = 0.78 + t * 0.18;
        return [shade, shade * 0.95, shade * 0.9];
      },
      true
    )
  );
  mainTrunk.dispose();

  const trunkGeom = mergeGeometries(trunkParts, false)!;
  trunkParts.forEach((g) => g.dispose());

  // 5 closely overlapping ruffled evergreen bough whorls (openEnded=true avoids hidden bottom-cap tris & dark seam gaps!)
  const tiers = [
    { yBase: 1.45, height: 2.75, radius: 2.45, radialSegs: 12, rotY: 0.0, droop: 0.36 },
    { yBase: 2.75, height: 2.50, radius: 2.04, radialSegs: 12, rotY: 0.52, droop: 0.31 },
    { yBase: 4.05, height: 2.25, radius: 1.62, radialSegs: 10, rotY: 1.15, droop: 0.25 },
    { yBase: 5.25, height: 2.05, radius: 1.18, radialSegs: 10, rotY: 1.78, droop: 0.19 },
    { yBase: 6.45, height: 1.95, radius: 0.70, radialSegs: 8, rotY: 2.42, droop: 0.11 },
  ];

  const foliageParts: THREE.BufferGeometry[] = [];
  for (let ti = 0; ti < tiers.length; ti++) {
    const tier = tiers[ti];
    const cone = new THREE.ConeGeometry(tier.radius, tier.height, tier.radialSegs, 1, true);
    const pos = cone.attributes.position;

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const r = Math.hypot(x, z);
      const angle = Math.atan2(z, x);

      if (r > 0.05) {
        const heightNorm = (y + tier.height * 0.5) / tier.height;
        const boughWave = Math.cos(angle * (tier.radialSegs * 0.5));
        const radialScale =
          1.0 + (1.0 - heightNorm) * (boughWave * 0.22 + Math.sin(angle * 3 + ti * 1.4) * 0.06);
        x *= radialScale;
        z *= radialScale;
        y -= (1.0 - heightNorm) * tier.droop * (0.55 + 0.45 * boughWave);
      }
      pos.setXYZ(i, x, y, z);
    }

    cone.rotateY(tier.rotY);
    cone.translate(0, tier.yBase + tier.height * 0.5, 0);

    const tierFrac = ti / (tiers.length - 1);
    foliageParts.push(
      prepareColoredGeometry(
        cone,
        (x, _y, z, _nx, ny) => {
          const rNorm = THREE.MathUtils.clamp(Math.hypot(x, z) / Math.max(0.4, tier.radius), 0, 1);
          const upLight = THREE.MathUtils.clamp(ny * 0.5 + 0.5, 0, 1);
          const lum = 0.60 + tierFrac * 0.24 + rNorm * 0.15 + upLight * 0.16;
          return [lum * 0.94, lum * 1.04, lum * 0.96];
        },
        false
      )
    );
    cone.dispose();
  }

  const foliageGeom = mergeGeometries(foliageParts, false)!;
  foliageParts.forEach((g) => g.dispose());
  foliageGeom.computeBoundingSphere();
  trunkGeom.computeBoundingSphere();

  return { trunkGeom, foliageGeom };
}

/**
 * Species 2: Lush Riverside Broadleaf Tree (Oak / Beech / Henley Thames Woodland)
 * - Smooth flared trunk splitting into 4 organic forked branches.
 * - 7 overlapping smoothly shaded organic foliage lobes (detail=1 + pre-computed smooth normals:
 *   only ~560 tris/tree for silky 60 FPS on GTX 1650 while looking lush and rounded!).
 */
export function createBroadleafTreeGeometries(): TreeGeometryPair {
  const trunkParts: THREE.BufferGeometry[] = [];

  const flare = new THREE.CylinderGeometry(0.32, 0.58, 1.05, 8, 1);
  flare.translate(0, 0.525, 0);
  trunkParts.push(prepareColoredGeometry(flare, () => [0.76, 0.72, 0.68], true));
  flare.dispose();

  const bole = new THREE.CylinderGeometry(0.24, 0.34, 3.1, 8, 1);
  bole.translate(0, 2.35, 0);
  trunkParts.push(prepareColoredGeometry(bole, () => [0.88, 0.84, 0.80], true));
  bole.dispose();

  const branchSpecs = [
    { rotZ: 0.52, rotY: 0.2, len: 2.35, rTop: 0.09, rBot: 0.18, y: 3.45 },
    { rotZ: 0.58, rotY: 1.85, len: 2.15, rTop: 0.08, rBot: 0.17, y: 3.30 },
    { rotZ: 0.48, rotY: 3.45, len: 2.25, rTop: 0.09, rBot: 0.17, y: 3.55 },
    { rotZ: 0.54, rotY: 5.05, len: 2.05, rTop: 0.08, rBot: 0.16, y: 3.35 },
  ];

  for (const b of branchSpecs) {
    const br = new THREE.CylinderGeometry(b.rTop, b.rBot, b.len, 6, 1);
    br.translate(0, b.len * 0.5, 0);
    br.rotateZ(b.rotZ);
    br.rotateY(b.rotY);
    br.translate(0, b.y, 0);
    trunkParts.push(prepareColoredGeometry(br, () => [0.84, 0.80, 0.76], true));
    br.dispose();
  }

  const trunkGeom = mergeGeometries(trunkParts, false)!;
  trunkParts.forEach((g) => g.dispose());

  // 7 overlapping smoothly shaded organic leaf-cluster domes (pre-computed smooth normals!)
  const lobes = [
    { x: 0.0, y: 6.15, z: 0.0, rx: 2.25, ry: 1.90, rz: 2.25 },
    { x: 0.18, y: 7.55, z: -0.12, rx: 1.62, ry: 1.38, rz: 1.62 },
    { x: 1.68, y: 5.55, z: 0.55, rx: 1.60, ry: 1.38, rz: 1.56 },
    { x: -1.65, y: 5.65, z: 0.65, rx: 1.56, ry: 1.35, rz: 1.60 },
    { x: 0.35, y: 5.35, z: 1.72, rx: 1.52, ry: 1.28, rz: 1.50 },
    { x: -0.45, y: 5.85, z: -1.65, rx: 1.60, ry: 1.42, rz: 1.56 },
    { x: 1.22, y: 6.75, z: -0.95, rx: 1.42, ry: 1.24, rz: 1.42 },
  ];

  const foliageParts: THREE.BufferGeometry[] = [];
  for (let li = 0; li < lobes.length; li++) {
    const l = lobes[li];
    // SphereGeometry is indexed (unlike IcosahedronGeometry), so computeVertexNormals() produces silky-smooth foliage!
    const sph = new THREE.SphereGeometry(1.0, 12, 9);
    const pos = sph.attributes.position;

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      // Perturb strictly by unit direction (x,y,z) so seam vertices match identically
      const n1 =
        Math.sin(x * 3.6 + li * 1.7) *
        Math.cos(y * 3.4 - li * 1.1) *
        Math.sin(z * 3.9 + li * 0.9);
      const bump = 1.0 + n1 * 0.14;
      x *= l.rx * bump;
      y *= l.ry * bump;
      z *= l.rz * bump;
      pos.setXYZ(i, x + l.x, y + l.y, z + l.z);
    }

    foliageParts.push(
      prepareColoredGeometry(
        sph,
        (_x, y, _z, _nx, ny) => {
          const hNorm = THREE.MathUtils.clamp((y - 3.9) / 4.8, 0, 1);
          const up = THREE.MathUtils.clamp(ny * 0.5 + 0.5, 0, 1);
          const lum = 0.54 + hNorm * 0.34 + up * 0.22;
          return [lum * 1.02, lum * 1.05, lum * 0.90];
        },
        true
      )
    );
    sph.dispose();
  }

  const foliageGeom = mergeGeometries(foliageParts, false)!;
  foliageParts.forEach((g) => g.dispose());
  foliageGeom.computeBoundingSphere();
  trunkGeom.computeBoundingSphere();

  return { trunkGeom, foliageGeom };
}

/**
 * Low multi-lobe smoothly shaded lakeside bush/shrub softening the water's edge.
 */
export function createLakesideShrubGeometry(): THREE.BufferGeometry {
  const clusters = [
    { x: 0.0, y: 0.72, z: 0.0, rx: 1.10, ry: 0.80, rz: 1.05 },
    { x: 0.72, y: 0.55, z: 0.32, rx: 0.82, ry: 0.62, rz: 0.78 },
    { x: -0.68, y: 0.58, z: -0.28, rx: 0.84, ry: 0.64, rz: 0.80 },
  ];

  const parts: THREE.BufferGeometry[] = [];
  for (let ci = 0; ci < clusters.length; ci++) {
    const c = clusters[ci];
    const g = new THREE.SphereGeometry(1.0, 10, 7);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const bump = 1.0 + Math.sin(x * 4.5 + ci) * Math.cos(z * 4.5 - ci) * 0.13;
      x = x * c.rx * bump + c.x;
      y = Math.max(0.0, y * c.ry * bump + c.y);
      z = z * c.rz * bump + c.z;
      pos.setXYZ(i, x, y, z);
    }
    parts.push(
      prepareColoredGeometry(
        g,
        (_x, y, _z, _nx, ny) => {
          const hNorm = THREE.MathUtils.clamp(y / 1.5, 0, 1);
          const lum = 0.56 + hNorm * 0.32 + Math.max(0, ny) * 0.18;
          return [lum * 0.98, lum * 1.06, lum * 0.88];
        },
        true
      )
    );
    g.dispose();
  }

  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Faceted shoreline alpine granite boulder (~80 tris).
 */
export function createShorelineBoulderGeometry(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(1.0, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const n = 1.0 + Math.sin(x * 3.1 + z * 2.4) * 0.16 + Math.cos(y * 3.7) * 0.10;
    x *= 1.25 * n;
    y *= 0.68 * n;
    z *= 1.05 * n;
    pos.setXYZ(i, x, y + 0.32, z);
  }
  const res = prepareColoredGeometry(
    g,
    (_x, y, _z, _nx, ny) => {
      const topMoss = THREE.MathUtils.clamp(ny, 0, 1);
      const base = 0.62 + THREE.MathUtils.clamp(y / 1.1, 0, 1) * 0.25;
      return [base * (1 - topMoss * 0.12), base * (1 + topMoss * 0.08), base * (1 - topMoss * 0.10)];
    },
    false
  );
  g.dispose();
  res.computeBoundingSphere();
  return res;
}
