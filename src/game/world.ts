import * as THREE from 'three';
import type { GraphicsPreset, SceneryTheme } from './types';
import {
  createAlpineSpruceGeometries,
  createBroadleafTreeGeometries,
  createLakesideShrubGeometry,
  createShorelineBoulderGeometry,
} from './treeModels';
import {
  type WaterThemeColors,
  createWaterSurface,
  updateWaterTheme,
} from './waterShader';

export interface ThemePalette extends WaterThemeColors {
  name: string;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  bankColor: number;
  treePrimary: number;
  treeSecondary: number;
  skySunGlow: THREE.Color;
}

export const SCENERY_THEMES: Record<SceneryTheme, ThemePalette> = {
  alpine_morning: {
    name: 'Alpine Clear Morning',
    deepColor: new THREE.Color(0x0b3a4f),
    shallowColor: new THREE.Color(0x1f7e8e),
    skyHorizonColor: new THREE.Color(0xdcebf7),
    skyZenithColor: new THREE.Color(0x286eb0),
    sunColor: new THREE.Color(0xfff0c8),
    skySunGlow: new THREE.Color(0xffd896),
    sunDir: new THREE.Vector3(-0.46, 0.34, -0.82),
    fogColor: new THREE.Color(0xc8dceb),
    fogDensity: 0.00082,
    sunIntensity: 2.45,
    hemiSky: 0xc2dff7,
    hemiGround: 0x354d38,
    hemiIntensity: 0.92,
    bankColor: 0x3e693b,
    treePrimary: 0x224930,
    treeSecondary: 0x325f3c,
  },
  henley_day: {
    name: 'Henley Clear Day',
    deepColor: new THREE.Color(0x13485c),
    shallowColor: new THREE.Color(0x2e757a),
    skyHorizonColor: new THREE.Color(0xd8eaf8),
    skyZenithColor: new THREE.Color(0x2b75c4),
    sunColor: new THREE.Color(0xfff7e2),
    skySunGlow: new THREE.Color(0xfff1cc),
    sunDir: new THREE.Vector3(0.42, 0.58, -0.69),
    fogColor: new THREE.Color(0xcde0ef),
    fogDensity: 0.00078,
    sunIntensity: 2.55,
    hemiSky: 0xd8eeff,
    hemiGround: 0x3f6334,
    hemiIntensity: 0.98,
    bankColor: 0x4c7c3b,
    treePrimary: 0x2c612e,
    treeSecondary: 0x437c39,
  },
  twilight_gold: {
    name: 'Clear Twilight Gold',
    deepColor: new THREE.Color(0x091d34),
    shallowColor: new THREE.Color(0x1f4564),
    skyHorizonColor: new THREE.Color(0xe69566),
    skyZenithColor: new THREE.Color(0x182e59),
    sunColor: new THREE.Color(0xffa65c),
    skySunGlow: new THREE.Color(0xffbd75),
    sunDir: new THREE.Vector3(0.32, 0.17, -0.93),
    fogColor: new THREE.Color(0x6e6c7a),
    fogDensity: 0.00088,
    sunIntensity: 2.15,
    hemiSky: 0xd49c88,
    hemiGround: 0x212c38,
    hemiIntensity: 0.78,
    bankColor: 0x263b2d,
    treePrimary: 0x182f25,
    treeSecondary: 0x223e2c,
  },
};

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunGlow;
  uniform vec3 uSunDir;

  varying vec3 vDir;

  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
    vec3 sunD = normalize(uSunDir);
    float sunDot = max(dot(d, sunD), 0.0);
    col += uSunGlow * pow(sunDot, 10.0) * 0.42;
    col += vec3(1.0, 0.96, 0.88) * smoothstep(0.9985, 0.9996, sunDot) * 1.4;
    gl_FragColor = vec4(col, 1.0);
  }
`;

// Custom GLSL water droplet & mist splash shader (crisp arcing droplets + soft sun glint)
const SPLASH_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;

  varying float vAlpha;

  void main() {
    vAlpha = aAlpha;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * (290.0 / max(1.0, -mvPos.z)), 2.0, 44.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SPLASH_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunTint;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.01) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float r = length(p);
    if (r > 0.5) discard;

    // Soft bright sunlit droplet core fading smoothly to misty edge
    float core = smoothstep(0.5, 0.06, r);
    float sparkle = smoothstep(0.24, 0.0, length(p - vec2(-0.08, -0.08)));
    vec3 col = mix(vec3(0.84, 0.95, 1.0), uSunTint, 0.25) + vec3(0.25) * sparkle;
    gl_FragColor = vec4(col, core * vAlpha * 0.88);
  }
`;

/**
 * Upgraded GPU-friendly Water Splash & Oar Puddle System
 * Zero runtime allocations: 420 glistening water droplets + 4 live shader oar puddles.
 */
export class WaterSplashSystem {
  public readonly points: THREE.Points;
  private readonly maxParticles = 420;
  private readonly positions: Float32Array;
  private readonly velocities: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly ages: Float32Array;
  private readonly lifetimes: Float32Array;
  private readonly material: THREE.ShaderMaterial;
  private cursor = 0;

  // Pool of 4 active oar puddle rings shared with waterShader uPuddles[4]
  public readonly puddles: THREE.Vector4[] = [
    new THREE.Vector4(0, 0, 99, 0),
    new THREE.Vector4(0, 0, 99, 0),
    new THREE.Vector4(0, 0, 99, 0),
    new THREE.Vector4(0, 0, 99, 0),
  ];
  private puddleCursor = 0;

  constructor() {
    this.positions = new Float32Array(this.maxParticles * 3);
    this.velocities = new Float32Array(this.maxParticles * 3);
    this.sizes = new Float32Array(this.maxParticles);
    this.alphas = new Float32Array(this.maxParticles);
    this.ages = new Float32Array(this.maxParticles);
    this.lifetimes = new Float32Array(this.maxParticles);

    for (let i = 0; i < this.maxParticles; i++) {
      this.ages[i] = 999;
      this.lifetimes[i] = 1;
      this.positions[i * 3 + 1] = -999;
      this.alphas[i] = 0;
      this.sizes[i] = 0.2;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geom.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    geom.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));

    this.material = new THREE.ShaderMaterial({
      vertexShader: SPLASH_VERTEX_SHADER,
      fragmentShader: SPLASH_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uSunTint: { value: new THREE.Color(0xfff4dc) },
      },
    });

    this.points = new THREE.Points(geom, this.material);
    this.points.frustumCulled = false;
  }

  public setSunTint(color: THREE.Color): void {
    this.material.uniforms.uSunTint.value.copy(color);
  }

  public spawnOarPuddle(worldPos: THREE.Vector3, intensity = 1.0): void {
    const p = this.puddles[this.puddleCursor];
    this.puddleCursor = (this.puddleCursor + 1) % this.puddles.length;
    p.set(worldPos.x, worldPos.z, 0.01, Math.min(1.3, Math.max(0.45, intensity)));
  }

  public emitBurst(
    origin: THREE.Vector3,
    count: number,
    speedBiasZ: number,
    intensity = 1.0,
    mistRatio = 0.35
  ): void {
    for (let k = 0; k < count; k++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % this.maxParticles;
      const i3 = idx * 3;
      const isMist = Math.random() < mistRatio;

      this.positions[i3] = origin.x + (Math.random() - 0.5) * 0.28;
      this.positions[i3 + 1] = Math.max(0.04, origin.y + Math.random() * 0.1);
      this.positions[i3 + 2] = origin.z + (Math.random() - 0.5) * 0.28;

      const spread = isMist ? 2.1 : 1.5;
      this.velocities[i3] = (Math.random() - 0.5) * spread * intensity;
      this.velocities[i3 + 1] = (isMist ? 0.8 + Math.random() * 1.1 : 1.4 + Math.random() * 2.2) * intensity;
      this.velocities[i3 + 2] = speedBiasZ + (Math.random() - 0.35) * 1.6 * intensity;

      this.sizes[idx] = isMist ? 0.45 + Math.random() * 0.32 : 0.16 + Math.random() * 0.18;
      this.ages[idx] = 0;
      this.lifetimes[idx] = isMist ? 0.55 + Math.random() * 0.35 : 0.38 + Math.random() * 0.3;
      this.alphas[idx] = isMist ? 0.55 : 0.95;
    }
  }

  public update(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);
    let dirty = false;

    for (let i = 0; i < this.maxParticles; i++) {
      if (this.ages[i] < this.lifetimes[i]) {
        this.ages[i] += clampedDt;
        const t = this.ages[i] / this.lifetimes[i];
        const i3 = i * 3;
        this.velocities[i3 + 1] -= 7.4 * clampedDt;
        this.positions[i3] += this.velocities[i3] * clampedDt;
        this.positions[i3 + 1] += this.velocities[i3 + 1] * clampedDt;
        this.positions[i3 + 2] += this.velocities[i3 + 2] * clampedDt;
        this.alphas[i] = Math.max(0, (1 - t) * (1 - t * 0.5));
        if (this.positions[i3 + 1] < 0 || t >= 1) {
          this.ages[i] = this.lifetimes[i];
          this.alphas[i] = 0;
          this.positions[i3 + 1] = -999;
        }
        dirty = true;
      }
    }

    for (let p = 0; p < this.puddles.length; p++) {
      if (this.puddles[p].z < 4.0) {
        this.puddles[p].z += clampedDt;
      }
    }

    if (dirty) {
      (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.points.geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.points.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    }
  }
}

/**
 * Full 2200m 3D Regatta Course Environment
 * Pairs crisp clear procedural skies with 600 instanced multi-species 3D shoreline trees,
 * shrubs, boulders, boathouses, and Albano buoys for smooth GTX 1650 DX11 performance.
 */
export class RegattaWorld {
  public readonly waterMesh: THREE.Mesh;
  public readonly waterMaterial: THREE.ShaderMaterial;
  public readonly skyMesh: THREE.Mesh;
  public readonly skyMaterial: THREE.ShaderMaterial;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly splashes = new WaterSplashSystem();

  private readonly scene: THREE.Scene;
  private readonly bankMat: THREE.MeshStandardMaterial;
  private readonly treeMatA: THREE.MeshStandardMaterial;
  private readonly treeMatB: THREE.MeshStandardMaterial;
  private readonly finishGantryGroup = new THREE.Group();
  private readonly courseLengthM = 2300;
  private readonly maxAnisotropy: number;
  private currentTheme: SceneryTheme = 'alpine_morning';

  public static readonly LANE_WIDTH = 9.0;
  public static getLaneX(laneIndex: number): number {
    return (laneIndex - 2.5) * RegattaWorld.LANE_WIDTH;
  }

  constructor(
    scene: THREE.Scene,
    theme: SceneryTheme,
    preset: GraphicsPreset,
    maxAnisotropy = 8
  ) {
    this.scene = scene;
    this.currentTheme = theme;
    this.maxAnisotropy = Math.min(8, maxAnisotropy);
    const palette = SCENERY_THEMES[theme];

    scene.fog = new THREE.FogExp2(palette.fogColor.getHex(), palette.fogDensity);

    // 1. Crisp Clear Procedural Sky Dome
    this.skyMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: palette.skyZenithColor.clone() },
        uHorizon: { value: palette.skyHorizonColor.clone() },
        uSunGlow: { value: palette.skySunGlow.clone() },
        uSunDir: { value: palette.sunDir.clone().normalize() },
      },
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(980, 24, 16), this.skyMaterial);
    this.skyMesh.frustumCulled = false;
    scene.add(this.skyMesh);

    // 2. Lighting (1 directional sun + 1 hemisphere bounce)
    this.hemiLight = new THREE.HemisphereLight(
      palette.hemiSky,
      palette.hemiGround,
      palette.hemiIntensity
    );
    scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(palette.sunColor.getHex(), palette.sunIntensity);
    this.sunLight.position.copy(palette.sunDir).multiplyScalar(120);
    this.sunLight.castShadow = preset !== 'performance';
    const shadowRes = preset === 'high' ? 2048 : 1024;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 260;
    const d = 48;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // 3. Upgraded Water Surface (live oar puddles + clear sky reflections)
    const waterSegs = preset === 'performance' ? 48 : preset === 'balanced' ? 88 : 124;
    const { mesh, material } = createWaterSurface(palette, waterSegs);
    this.waterMesh = mesh;
    this.waterMaterial = material;
    this.waterMaterial.uniforms.uPuddles.value = this.splashes.puddles;
    scene.add(this.waterMesh);

    // 4. Foreground shoreline banks & multi-species instanced 3D forest (low draw calls, high detail)
    this.bankMat = new THREE.MeshStandardMaterial({
      color: palette.bankColor,
      roughness: 0.92,
      flatShading: true,
    });
    // Lighten base material slightly so baked vertex AO (0.55..1.05) + instanceColor yield rich natural tones
    this.treeMatA = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.treePrimary).multiplyScalar(1.38),
      roughness: 0.86,
      vertexColors: true,
      flatShading: true,
    });
    this.treeMatB = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.treeSecondary).multiplyScalar(1.38),
      roughness: 0.84,
      vertexColors: true,
      flatShading: false,
    });

    this.buildGentleShorelines();
    this.buildInstancedTrees();
    this.buildAlbanoBuoys();
    this.buildStartPontoonAndMarkers();
    this.buildBoathouses();
    this.buildFinishGantry(2000);
    scene.add(this.finishGantryGroup);
    scene.add(this.splashes.points);
  }

  private sampleBankHeight(side: -1 | 1, absX: number, worldZ: number): number {
    // Bank center is at x = side * 96, width = 76 => inner shore edge at absX = 58, outer edge at 134
    const distFromShore = THREE.MathUtils.clamp(absX - 58, 0, 76);
    const shoreT = THREE.MathUtils.clamp((distFromShore - 5) / 68, 0, 1);
    const localZ = worldZ + this.courseLengthM * 0.45;
    const gentle = Math.sin(localZ * 0.015 + side) * 1.4 + Math.cos(localZ * 0.032) * 0.7;
    const outerFade = 1.0 - THREE.MathUtils.smoothstep(shoreT, 0.72, 1.0) * 0.45;
    return -1.1 + Math.pow(shoreT, 1.2) * 7.8 * outerFade + shoreT * gentle;
  }

  private buildGentleShorelines(): void {
    // Low natural grass/stone embankments framing the 6-lane course without hiding the Alpine panorama
    for (const side of [-1, 1] as const) {
      const bankGeom = new THREE.PlaneGeometry(76, this.courseLengthM + 460, 14, 72);
      bankGeom.rotateX(-Math.PI / 2);
      const pos = bankGeom.attributes.position;

      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i); // -38..+38
        const lz = pos.getZ(i);
        const worldX = Math.abs(side * 96 + lx);
        const worldZ = lz - this.courseLengthM * 0.45;
        pos.setY(i, this.sampleBankHeight(side, worldX, worldZ));
      }
      bankGeom.computeVertexNormals();

      const bank = new THREE.Mesh(bankGeom, this.bankMat);
      bank.position.set(side * 96, 0, -this.courseLengthM * 0.45);
      bank.receiveShadow = true;
      this.scene.add(bank);
    }
  }

  private buildInstancedTrees(): void {
    // v1.2 Multi-species instanced shoreline forest (600 rich 3D trees/shrubs/rocks in just 6 draw calls!)
    const spruceCount = 220;
    const broadleafCount = 180;
    const shrubCount = 120;
    const boulderCount = 80;

    const spruce = createAlpineSpruceGeometries();
    const broadleaf = createBroadleafTreeGeometries();
    const shrubGeom = createLakesideShrubGeometry();
    const boulderGeom = createShorelineBoulderGeometry();

    const barkMatSpruce = new THREE.MeshStandardMaterial({
      color: 0x5c4330,
      roughness: 0.94,
      vertexColors: true,
    });
    const barkMatOak = new THREE.MeshStandardMaterial({
      color: 0x6b513b,
      roughness: 0.92,
      vertexColors: true,
    });
    const boulderMat = new THREE.MeshStandardMaterial({
      color: 0x828c96,
      roughness: 0.9,
      vertexColors: true,
      flatShading: true,
    });

    const spruceTrunks = new THREE.InstancedMesh(spruce.trunkGeom, barkMatSpruce, spruceCount);
    const spruceCrowns = new THREE.InstancedMesh(spruce.foliageGeom, this.treeMatA, spruceCount);
    const oakTrunks = new THREE.InstancedMesh(broadleaf.trunkGeom, barkMatOak, broadleafCount);
    const oakCrowns = new THREE.InstancedMesh(broadleaf.foliageGeom, this.treeMatB, broadleafCount);
    const shrubs = new THREE.InstancedMesh(shrubGeom, this.treeMatB, shrubCount);
    const boulders = new THREE.InstancedMesh(boulderGeom, boulderMat, boulderCount);

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();

    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // 1. Tall 5-tier Alpine Spruces (clustered naturally on mid-to-upper banks)
    for (let i = 0; i < spruceCount; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const z = 95 - rand() * (this.courseLengthM + 200);
      const inland = 70 + rand() * 54;
      const y = Math.max(0.25, this.sampleBankHeight(side, inland, z) - 0.18);
      const s = 0.85 + rand() * 0.95;

      dummy.position.set(side * inland, y, z);
      dummy.rotation.set((rand() - 0.5) * 0.05, rand() * Math.PI * 2, (rand() - 0.5) * 0.05);
      dummy.scale.set(s * (0.9 + rand() * 0.2), s * (0.95 + rand() * 0.35), s * (0.9 + rand() * 0.2));
      dummy.updateMatrix();

      spruceTrunks.setMatrixAt(i, dummy.matrix);
      spruceCrowns.setMatrixAt(i, dummy.matrix);

      // Natural evergreen variation (deep pine -> sunlit blue-spruce -> fresh alpine green)
      const v = 0.82 + rand() * 0.34;
      tint.setRGB(v * (0.92 + rand() * 0.12), v * (0.98 + rand() * 0.10), v * (0.92 + rand() * 0.16));
      spruceCrowns.setColorAt(i, tint);
    }

    // 2. Lush Forked Broadleaf Oak & Riverside Trees (closer to shoreline & mixed through groves)
    for (let i = 0; i < broadleafCount; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const z = 100 - rand() * (this.courseLengthM + 210);
      const inland = 65 + rand() * 48;
      const y = Math.max(0.15, this.sampleBankHeight(side, inland, z) - 0.22);
      const s = 0.80 + rand() * 0.82;

      dummy.position.set(side * inland, y, z);
      dummy.rotation.set((rand() - 0.5) * 0.06, rand() * Math.PI * 2, (rand() - 0.5) * 0.06);
      dummy.scale.set(s * (0.92 + rand() * 0.22), s * (0.88 + rand() * 0.28), s * (0.92 + rand() * 0.22));
      dummy.updateMatrix();

      oakTrunks.setMatrixAt(i, dummy.matrix);
      oakCrowns.setMatrixAt(i, dummy.matrix);

      // Lush emerald, warm sunlit meadow-green, and occasional golden birch highlight
      const isGolden = rand() < 0.12;
      if (isGolden) {
        tint.setRGB(1.25 + rand() * 0.15, 1.12 + rand() * 0.10, 0.68 + rand() * 0.12);
      } else {
        const v = 0.84 + rand() * 0.32;
        tint.setRGB(v * (0.94 + rand() * 0.14), v * (1.0 + rand() * 0.12), v * (0.86 + rand() * 0.12));
      }
      oakCrowns.setColorAt(i, tint);
    }

    // 3. Low Lakeside Bushes right along the water's edge
    for (let i = 0; i < shrubCount; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const z = 90 - rand() * (this.courseLengthM + 180);
      const inland = 62 + rand() * 14;
      const y = Math.max(0.0, this.sampleBankHeight(side, inland, z) - 0.12);
      const s = 0.75 + rand() * 0.95;

      dummy.position.set(side * inland, y, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(s * 1.15, s * 0.82, s * 1.15);
      dummy.updateMatrix();

      shrubs.setMatrixAt(i, dummy.matrix);
      const v = 0.82 + rand() * 0.30;
      tint.setRGB(v * 0.96, v * 1.05, v * 0.86);
      shrubs.setColorAt(i, tint);
    }

    // 4. Granite Alpine Shoreline Boulders along the bank edge
    for (let i = 0; i < boulderCount; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const z = 80 - rand() * (this.courseLengthM + 160);
      const inland = 60 + rand() * 9;
      const y = Math.max(-0.1, this.sampleBankHeight(side, inland, z) - 0.15);
      const s = 0.65 + rand() * 1.35;

      dummy.position.set(side * inland, y, z);
      dummy.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
      dummy.scale.set(s, s * (0.65 + rand() * 0.4), s);
      dummy.updateMatrix();
      boulders.setMatrixAt(i, dummy.matrix);
    }

    for (const inst of [spruceTrunks, spruceCrowns, oakTrunks, oakCrowns, shrubs, boulders]) {
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.receiveShadow = true;
    }

    this.scene.add(spruceTrunks, spruceCrowns, oakTrunks, oakCrowns, shrubs, boulders);
  }

  private buildAlbanoBuoys(): void {
    const spacing = 20;
    const steps = Math.floor(2200 / spacing) + 1;
    const lineXs: number[] = [];
    for (let lane = 0; lane <= 6; lane++) {
      lineXs.push((lane - 3) * RegattaWorld.LANE_WIDTH);
    }

    const total = steps * lineXs.length;
    const buoyGeom = new THREE.SphereGeometry(0.19, 8, 6);
    const buoyMat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.06 });
    const inst = new THREE.InstancedMesh(buoyGeom, buoyMat, total);

    const dummy = new THREE.Object3D();
    const colorRed = new THREE.Color(0xe63946);
    const colorYellow = new THREE.Color(0xf4b942);
    const colorWhite = new THREE.Color(0xf1f5f9);
    const colorOrange = new THREE.Color(0xf97316);

    let idx = 0;
    for (let s = 0; s < steps; s++) {
      const distM = s * spacing;
      const z = -distM;
      for (let lx = 0; lx < lineXs.length; lx++) {
        dummy.position.set(lineXs[lx], 0.06, z);
        const isMilestone = distM > 0 && distM % 500 === 0;
        const sc = isMilestone ? 1.65 : 1.0;
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);

        if (distM <= 100 || (distM >= 1750 && distM <= 2000)) {
          inst.setColorAt(idx, colorRed);
        } else if (isMilestone) {
          inst.setColorAt(idx, colorOrange);
        } else {
          inst.setColorAt(idx, s % 2 === 0 ? colorWhite : colorYellow);
        }
        idx++;
      }
    }

    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.scene.add(inst);
  }

  private buildStartPontoonAndMarkers(): void {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a6d4b, roughness: 0.82 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.45 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 });

    const pontoon = new THREE.Mesh(new THREE.BoxGeometry(62, 0.35, 3.6), woodMat);
    pontoon.position.set(0, 0.22, 8.5);
    pontoon.receiveShadow = true;
    this.scene.add(pontoon);

    for (let lane = 0; lane < 6; lane++) {
      const lx = RegattaWorld.getLaneX(lane);
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.3, 1.4), whiteMat);
      box.position.set(lx, 1.05, 8.7);
      this.scene.add(box);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.16, 1.6), redMat);
      roof.position.set(lx, 1.75, 8.7);
      this.scene.add(roof);
    }

    for (let distM = 250; distM <= 2000; distM += 250) {
      const signTex = this.createDistanceSignTexture(`${distM}m`);
      const signMat = new THREE.MeshBasicMaterial({ map: signTex });
      for (const side of [-1, 1]) {
        const board = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.2, 0.25), signMat);
        board.position.set(side * 34, 1.7, -distM);
        this.scene.add(board);

        const floatBase = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.35, 1.2), whiteMat);
        floatBase.position.set(side * 34, 0.2, -distM);
        this.scene.add(floatBase);
      }
    }
  }

  private buildBoathouses(): void {
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf3efe8, roughness: 0.72 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x3b4d5e, roughness: 0.78 });
    const dockMat = new THREE.MeshStandardMaterial({ color: 0x7c6142, roughness: 0.85 });

    const placements = [
      { x: -64, z: -180 },
      { x: 65, z: -640 },
      { x: -66, z: -1280 },
      { x: 64, z: -1860 },
    ];

    for (const p of placements) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(14, 6.2, 24), wallMat);
      body.position.y = 3.2;
      g.add(body);

      const roof = new THREE.Mesh(new THREE.ConeGeometry(12.5, 4.2, 4), roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(0.85, 1, 1.45);
      roof.position.y = 8.2;
      g.add(roof);

      const dock = new THREE.Mesh(new THREE.BoxGeometry(10, 0.35, 22), dockMat);
      dock.position.set(p.x < 0 ? 10 : -10, 0.25, 0);
      g.add(dock);

      g.position.set(p.x, 0.2, p.z);
      this.scene.add(g);
    }
  }

  private buildFinishGantry(distanceM: number): void {
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.38, metalness: 0.3 });
    const bannerMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.42 });

    for (const side of [-1, 1]) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(2.6, 14, 3.2), pillarMat);
      tower.position.set(side * 35, 7, 0);
      this.finishGantryGroup.add(tower);
    }

    const span = new THREE.Mesh(new THREE.BoxGeometry(73, 2.2, 1.4), bannerMat);
    span.position.set(0, 12.6, 0);
    this.finishGantryGroup.add(span);

    const line = new THREE.Mesh(
      new THREE.BoxGeometry(62, 0.08, 0.35),
      new THREE.MeshBasicMaterial({ color: 0xef4444 })
    );
    line.position.set(0, 0.05, 0);
    this.finishGantryGroup.add(line);

    this.setFinishDistance(distanceM);
  }

  public setFinishDistance(distanceM: number | null): void {
    if (distanceM === null) {
      this.finishGantryGroup.visible = false;
    } else {
      this.finishGantryGroup.visible = true;
      this.finishGantryGroup.position.set(0, 0, -distanceM);
    }
  }

  private createDistanceSignTexture(label: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 240, 112);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 58px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 66);
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = Math.min(4, this.maxAnisotropy);
    return tex;
  }

  public setTheme(theme: SceneryTheme): void {
    this.currentTheme = theme;
    const p = SCENERY_THEMES[theme];
    this.scene.fog = new THREE.FogExp2(p.fogColor.getHex(), p.fogDensity);
    this.skyMaterial.uniforms.uZenith.value.copy(p.skyZenithColor);
    this.skyMaterial.uniforms.uHorizon.value.copy(p.skyHorizonColor);
    this.skyMaterial.uniforms.uSunGlow.value.copy(p.skySunGlow);
    this.skyMaterial.uniforms.uSunDir.value.copy(p.sunDir).normalize();

    this.sunLight.color.copy(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;

    this.bankMat.color.setHex(p.bankColor);
    this.treeMatA.color.setHex(p.treePrimary).multiplyScalar(1.38);
    this.treeMatB.color.setHex(p.treeSecondary).multiplyScalar(1.38);
    this.splashes.setSunTint(p.sunColor);

    updateWaterTheme(this.waterMaterial, p);
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    this.sunLight.castShadow = preset !== 'performance';
    const res = preset === 'high' ? 2048 : 1024;
    if (this.sunLight.shadow.mapSize.width !== res) {
      this.sunLight.shadow.mapSize.set(res, res);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    this.waterMaterial.uniforms.uWaveScale.value = preset === 'performance' ? 0.65 : 1.0;
  }

  public update(
    dt: number,
    elapsedSec: number,
    playerPos: THREE.Vector3,
    playerSpeedMps: number
  ): void {
    const p = SCENERY_THEMES[this.currentTheme];

    // Keep water plane and clear sky dome centered around player
    this.waterMesh.position.set(0, 0, playerPos.z - 220);
    this.skyMesh.position.set(playerPos.x, 0, playerPos.z);

    this.sunLight.position
      .copy(p.sunDir)
      .multiplyScalar(95)
      .add(playerPos);
    this.sunLight.target.position.copy(playerPos);

    this.waterMaterial.uniforms.uTime.value = elapsedSec;
    this.waterMaterial.uniforms.uBoatPos.value.copy(playerPos);
    this.waterMaterial.uniforms.uBoatSpeed.value = playerSpeedMps;

    this.splashes.update(dt);
  }
}
