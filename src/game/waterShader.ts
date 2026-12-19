import * as THREE from 'three';

export interface WaterThemeColors {
  deepColor: THREE.Color;
  shallowColor: THREE.Color;
  skyHorizonColor: THREE.Color;
  skyZenithColor: THREE.Color;
  sunColor: THREE.Color;
  sunDir: THREE.Vector3;
  fogColor: THREE.Color;
  fogDensity: number;
}

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaveScale;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec2 wp = worldPos.xz;

    // Smooth multi-directional glacial lake swell (DX11/GTX1650 optimized)
    float w1 = sin(wp.x * 0.21 + wp.y * 0.14 + uTime * 1.35) * 0.042;
    float w2 = cos(wp.x * 0.17 - wp.y * 0.26 + uTime * 1.05) * 0.032;
    float w3 = sin((wp.x + wp.y) * 0.46 - uTime * 2.05) * 0.015;
    float w4 = cos((wp.x * 0.62 - wp.y * 0.51) + uTime * 2.55) * 0.009;
    float h = (w1 + w2 + w3 + w4) * uWaveScale;

    worldPos.y += h;
    vWorldPos = worldPos.xyz;
    vWaveHeight = h;

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyZenith;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec3 uBoatPos;
  uniform float uBoatSpeed;
  uniform sampler2D uEnvMap;
  uniform float uHasEnvMap;
  // 4 live expanding oar blade puddle rings: vec4(worldX, worldZ, ageSec, intensity)
  uniform vec4 uPuddles[4];

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  // 6-octave analytical wave normal for crisp sunlight shimmer & mountain reflections
  vec3 computeWaterNormal(vec2 p, float t) {
    float dx = 0.0;
    float dz = 0.0;

    float ph1 = p.x * 0.48 + p.y * 0.32 + t * 1.55;
    dx += cos(ph1) * 0.048;
    dz += cos(ph1) * 0.032;

    float ph2 = p.x * -0.39 + p.y * 0.64 + t * 1.32;
    dx += cos(ph2) * -0.038;
    dz += cos(ph2) * 0.062;

    float ph3 = p.x * 1.38 - p.y * 1.08 + t * 2.45;
    dx += cos(ph3) * 0.030;
    dz += cos(ph3) * -0.024;

    float ph4 = p.x * 2.55 + p.y * 2.05 - t * 3.15;
    dx += cos(ph4) * 0.020;
    dz += cos(ph4) * 0.017;

    // Fine wind-driven capillary ripples
    float ph5 = p.x * 4.8 - p.y * 3.9 + t * 4.2;
    dx += cos(ph5) * 0.014;
    dz += cos(ph5) * -0.012;

    float ph6 = p.x * -6.3 - p.y * 5.2 - t * 4.9;
    dx += cos(ph6) * -0.009;
    dz += cos(ph6) * -0.008;

    return normalize(vec3(-dx, 1.0, -dz));
  }

  vec3 samplePanoramaReflection(vec3 reflDir) {
    float skyT = clamp(reflDir.y * 1.4, 0.0, 1.0);
    vec3 fallback = mix(uSkyHorizon, uSkyZenith, pow(skyT, 0.62));
    if (uHasEnvMap < 0.5) {
      return fallback;
    }
    // Map azimuth into mirrored panorama [0..2] aligned with the centered 90°-rotated Alpine vista
    float az = atan(reflDir.x, -reflDir.z); // -PI..PI
    float u = (az / 3.14159265) + 1.5; // matches panoramaMesh.rotation.y = PI/2
    float elev = clamp(reflDir.y, 0.0, 0.72) / 0.72;
    float v = mix(0.28, 0.98, pow(elev, 0.72));
    vec3 envCol = texture2D(uEnvMap, vec2(u, v)).rgb;
    // Blend high zenith smoothly toward sky zenith color
    return mix(envCol, uSkyZenith, smoothstep(0.55, 0.95, reflDir.y));
  }

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = computeWaterNormal(vWorldPos.xz, uTime);

    float wakeFoam = 0.0;
    vec2 rel = vWorldPos.xz - uBoatPos.xz;

    // 1. Dual-layer Kelvin V-wake + frothy bow collar & turbulent stern wash
    if (rel.y > -5.0 && rel.y < 46.0 && uBoatSpeed > 0.25) {
      float behind = max(0.0, rel.y + 4.1);
      float halfWidth = 0.22 + behind * 0.205;
      float edgeDist = abs(abs(rel.x) - halfWidth);
      float speedFactor = clamp(uBoatSpeed / 4.6, 0.0, 1.25);

      // Sharp frothy bow wave collar
      float bowDist = length(vec2(rel.x * 2.2, (rel.y + 4.0) * 1.3));
      float bowFoam = exp(-bowDist * bowDist * 1.9) * speedFactor * 0.85;

      // Primary & secondary Kelvin V arms
      float vArm1 = exp(-edgeDist * edgeDist * 4.5) * exp(-behind * 0.052);
      float edgeDist2 = abs(abs(rel.x) - (halfWidth * 0.68));
      float vArm2 = exp(-edgeDist2 * edgeDist2 * 6.5) * exp(-behind * 0.075) * 0.55;

      // Frothy centerline stern slipstream
      float centerTrail = exp(-rel.x * rel.x * 3.8) * exp(-behind * 0.078) * 0.42;
      float ripple = sin(behind * 4.2 - uTime * 10.5 + abs(rel.x) * 2.2) * 0.5 + 0.5;
      float froth = sin(vWorldPos.x * 9.0 + vWorldPos.z * 7.5 - uTime * 5.0) * 0.25 + 0.75;

      wakeFoam = (bowFoam + (vArm1 + vArm2) * (0.62 + 0.38 * ripple) * froth + centerTrail) * speedFactor;

      float sideSign = rel.x >= 0.0 ? 1.0 : -1.0;
      N = normalize(N + vec3(sideSign * (vArm1 + vArm2 * 0.6) * 0.32 * speedFactor, 0.0, -vArm1 * 0.16 * speedFactor));
    }

    // 2. Concentric expanding Oar Blade Puddle Rings left behind each drive
    for (int i = 0; i < 4; i++) {
      vec4 pd = uPuddles[i];
      if (pd.z > 0.0 && pd.z < 3.2) {
        vec2 dp = vWorldPos.xz - pd.xy;
        float dist = length(dp);
        float radius = 0.28 + pd.z * 0.72;
        float fade = exp(-pd.z * 0.95) * pd.w;
        float ring = exp(-pow((dist - radius) * 3.6, 2.0)) * fade;
        float swirl = exp(-dist * dist * 1.8) * exp(-pd.z * 1.35) * pd.w * 0.55;
        wakeFoam += (ring * 0.72 + swirl);
        if (dist > 0.02) {
          vec2 dir = dp / dist;
          N = normalize(N + vec3(dir.x * ring * 0.34, 0.0, dir.y * ring * 0.34));
        }
      }
    }

    // Schlick Fresnel reflection (clear alpine water)
    float NdotV = max(dot(N, V), 0.0);
    float fresnel = 0.05 + 0.95 * pow(1.0 - NdotV, 3.8);

    // Sample photorealistic reflected mountains & clouds
    vec3 R = reflect(-V, N);
    vec3 envRefl = samplePanoramaReflection(R);

    // Deep-to-shallow glacial emerald/cobalt water absorption
    float bankShallow = smoothstep(48.0, 96.0, abs(vWorldPos.x));
    float crestLift = clamp(vWaveHeight * 5.0 + 0.38 + bankShallow * 0.48, 0.0, 1.0);
    vec3 waterBody = mix(uDeepColor, uShallowColor, crestLift);

    // Subtle subsurface turquoise glow when viewing steep waves against sunlight
    vec3 L = normalize(uSunDir);
    float subSurf = pow(max(dot(V, -L + N * 0.45), 0.0), 4.0) * 0.16;
    waterBody += uShallowColor * subSurf;

    // Dual-lobe sun specular sparkle (crisp sun path across water)
    vec3 H = normalize(L + V);
    float specPinpoint = pow(max(dot(N, H), 0.0), 340.0) * 2.8;
    float specMedium = pow(max(dot(N, H), 0.0), 42.0) * 0.28;

    vec3 color = mix(waterBody, envRefl, clamp(fresnel * 0.88, 0.08, 0.94));
    color += uSunColor * (specPinpoint + specMedium);

    // Aerated whitewater foam along V-wake & oar puddles
    color = mix(color, vec3(0.95, 0.98, 1.0), clamp(wakeFoam * 0.72, 0.0, 0.88));

    // Exponential squared atmospheric fog matching scene.fog
    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
  }
`;

export function createWaterSurface(
  theme: WaterThemeColors,
  segments = 96
): { mesh: THREE.Mesh; material: THREE.ShaderMaterial } {
  const geom = new THREE.PlaneGeometry(520, 1500, segments, Math.round(segments * 1.8));
  geom.rotateX(-Math.PI / 2);

  const puddles = [
    new THREE.Vector4(0, 0, 99, 0),
    new THREE.Vector4(0, 0, 99, 0),
    new THREE.Vector4(0, 0, 99, 0),
    new THREE.Vector4(0, 0, 99, 0),
  ];

  const material = new THREE.ShaderMaterial({
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uWaveScale: { value: 1.0 },
      uDeepColor: { value: theme.deepColor.clone() },
      uShallowColor: { value: theme.shallowColor.clone() },
      uSkyHorizon: { value: theme.skyHorizonColor.clone() },
      uSkyZenith: { value: theme.skyZenithColor.clone() },
      uSunColor: { value: theme.sunColor.clone() },
      uSunDir: { value: theme.sunDir.clone().normalize() },
      uFogColor: { value: theme.fogColor.clone() },
      uFogDensity: { value: theme.fogDensity },
      uBoatPos: { value: new THREE.Vector3(0, 0, 0) },
      uBoatSpeed: { value: 0 },
      uEnvMap: { value: null },
      uHasEnvMap: { value: 0.0 },
      uPuddles: { value: puddles },
    },
  });

  const mesh = new THREE.Mesh(geom, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = false;
  return { mesh, material };
}

export function updateWaterTheme(
  material: THREE.ShaderMaterial,
  theme: WaterThemeColors,
  envTexture?: THREE.Texture | null
): void {
  material.uniforms.uDeepColor.value.copy(theme.deepColor);
  material.uniforms.uShallowColor.value.copy(theme.shallowColor);
  material.uniforms.uSkyHorizon.value.copy(theme.skyHorizonColor);
  material.uniforms.uSkyZenith.value.copy(theme.skyZenithColor);
  material.uniforms.uSunColor.value.copy(theme.sunColor);
  material.uniforms.uSunDir.value.copy(theme.sunDir).normalize();
  material.uniforms.uFogColor.value.copy(theme.fogColor);
  material.uniforms.uFogDensity.value = theme.fogDensity;
  if (envTexture !== undefined) {
    material.uniforms.uEnvMap.value = envTexture;
    material.uniforms.uHasEnvMap.value = envTexture ? 1.0 : 0.0;
  }
}
