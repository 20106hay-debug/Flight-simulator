import * as THREE from 'three';
import { EARTH_RADIUS, ATMOSPHERE_ALTITUDE_METERS } from '../physics/flightModel';
import { latLonToVector3, buildSurfaceHeadingQuaternion } from './runwayModel';
import { DroneTarget, WaypointRing } from '../types/flight';

// Map (lonDeg, latDeg) onto 4096x2048 equirectangular canvas pixels
function geoToPx(latDeg: number, lonDeg: number, width: number, height: number): [number, number] {
  const x = ((lonDeg + 180) / 360) * width;
  const y = ((90 - latDeg) / 180) * height;
  return [x, y];
}

function drawGeoPolygon(
  ctx: CanvasRenderingContext2D,
  coords: [number, number][], // [lat, lon]
  width: number,
  height: number,
  fill: string
) {
  if (coords.length < 3) return;
  ctx.fillStyle = fill;
  ctx.beginPath();
  coords.forEach(([lat, lon], idx) => {
    const [px, py] = geoToPx(lat, lon, width, height);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fill();
}

// Generate 2048x1024 procedural Earth Texture with geo-referenced continents & coastal shelves
export function createProceduralEarthTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d')!;

  // Deep bathymetric ocean gradient
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0, '#0a1c36');
  oceanGrad.addColorStop(0.25, '#0b2d4d');
  oceanGrad.addColorStop(0.5, '#0c3b63');
  oceanGrad.addColorStop(0.75, '#0b2d4d');
  oceanGrad.addColorStop(1, '#09192e');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, width, height);

  // Coastal shelf highlights around major regions
  ctx.fillStyle = '#134e75';
  const shelfPatches: [number, number, number, number][] = [
    [24, 120, 140, 110], // East China Sea / Taiwan
    [35, 138, 130, 100], // Japan coast
    [1, 104, 160, 110],  // Maritime SE Asia
    [52, 0, 140, 95],    // North Sea / UK
    [38, -75, 130, 95],  // US East Coast
    [25, 55, 110, 75],   // Persian Gulf
    [-33, 151, 90, 70],  // SE Australia
  ];
  for (const [lat, lon, rx, ry] of shelfPatches) {
    const [px, py] = geoToPx(lat, lon, width, height);
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // North America
  drawGeoPolygon(
    ctx,
    [
      [70, -162], [70, -135], [68, -95], [62, -75], [52, -55], [44, -66], [40, -73],
      [30, -81], [25, -80], [29, -90], [26, -97], [19, -96], [14, -84], [8, -78],
      [15, -93], [22, -106], [32, -117], [38, -123], [48, -125], [58, -137], [60, -150], [64, -166],
    ],
    width,
    height,
    '#2f5d2d'
  );

  // Greenland
  drawGeoPolygon(
    ctx,
    [[82, -35], [76, -18], [68, -28], [60, -44], [66, -54], [76, -68], [81, -55]],
    width,
    height,
    '#dce8f2'
  );

  // South America
  drawGeoPolygon(
    ctx,
    [
      [11, -74], [10, -62], [5, -52], [-5, -35], [-16, -39], [-24, -45], [-35, -55],
      [-46, -66], [-55, -67], [-52, -74], [-40, -74], [-22, -70], [-12, -77], [-2, -81], [6, -78],
    ],
    width,
    height,
    '#255928'
  );

  // Europe
  drawGeoPolygon(
    ctx,
    [
      [71, 28], [68, 45], [60, 58], [47, 40], [42, 28], [38, 22], [40, 15], [43, 5],
      [36, -6], [43, -9], [48, -4], [53, 5], [58, 8], [64, 10],
    ],
    width,
    height,
    '#3b6b35'
  );

  // UK & Ireland
  drawGeoPolygon(
    ctx,
    [[58.5, -5], [57, -2], [53, 1.5], [50.2, -5.2], [54, -4.5]],
    width,
    height,
    '#3f7238'
  );

  // Africa
  drawGeoPolygon(
    ctx,
    [
      [36, -6], [37, 10], [31, 32], [22, 37], [12, 51], [2, 45], [-10, 40], [-26, 33],
      [-34, 20], [-25, 14], [-10, 13], [4, 9], [5, -8], [14, -17], [26, -14],
    ],
    width,
    height,
    '#5e6e36'
  );

  // Asia
  drawGeoPolygon(
    ctx,
    [
      [73, 60], [74, 105], [70, 145], [66, 174], [58, 162], [53, 141], [42, 131],
      [35, 129], [39, 121], [31, 122], [23, 117], [20, 107], [12, 109], [2, 103.5],
      [8, 98], [16, 96], [22, 91], [15, 80], [8, 77], [23, 68], [25, 56], [13, 45],
      [30, 34], [36, 35], [41, 29], [46, 48], [60, 58],
    ],
    width,
    height,
    '#34632f'
  );

  // Taiwan (exact geo footprint)
  drawGeoPolygon(
    ctx,
    [[25.3, 121.5], [24.5, 121.85], [22.0, 120.85], [22.8, 120.2], [24.2, 120.5], [25.15, 121.2]],
    width,
    height,
    '#3f7a38'
  );

  // Japan Archipelago
  drawGeoPolygon(
    ctx,
    [[45.2, 141.8], [43.2, 145.5], [40.8, 141.5], [38.2, 141.0], [35.4, 140.4], [34.2, 136.5], [31.5, 130.6], [33.8, 130.0], [37.0, 136.8], [41.5, 140.0]],
    width,
    height,
    '#3d7637'
  );

  // Indonesia / Borneo / New Guinea
  drawGeoPolygon(ctx, [[5.5, 95.3], [1.2, 104.2], [-6.5, 106], [-8.5, 115], [-6.0, 105.5]], width, height, '#285e2a');
  drawGeoPolygon(ctx, [[6.5, 116], [1.5, 118], [-3.2, 115], [-2.5, 110], [2.5, 109.5]], width, height, '#285e2a');
  drawGeoPolygon(ctx, [[-1.5, 131], [-4.5, 141], [-9.5, 148], [-6.5, 146], [-2.5, 138]], width, height, '#2b612d');

  // Australia
  drawGeoPolygon(
    ctx,
    [
      [-12, 131], [-12, 142], [-20, 149], [-28, 153.5], [-37.5, 150], [-38, 141],
      [-34, 135], [-33, 121], [-34, 115], [-22, 114], [-15, 124],
    ],
    width,
    height,
    '#946a36'
  );

  // Desert Belts (Sahara, Arabian, Gobi, Central Australia)
  ctx.fillStyle = '#c2a66f';
  const deserts: [number, number, number, number, number][] = [
    [23, 13, 210, 75, -0.05],   // Sahara
    [24, 46, 85, 50, 0.25],     // Arabian Peninsula
    [41, 95, 130, 48, -0.1],    // Gobi
    [-25, 132, 95, 45, 0.05],   // Australian Outback
    [33, -110, 60, 40, 0.3],    // Southwest US / Sonora
  ];
  for (const [lat, lon, rx, ry, rot] of deserts) {
    const [px, py] = geoToPx(lat, lon, width, height);
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
    ctx.fill();
  }

  // Mountain Ridge Snow Highlights (Himalayas, Rockies, Andes, Alps)
  ctx.fillStyle = '#dfe9f3';
  const ridges: [number, number, number, number, number][] = [
    [32, 86, 105, 32, 0.22],   // Tibetan Plateau / Himalayas
    [46, 10, 40, 14, 0.1],     // European Alps
    [45, -112, 34, 95, -0.25], // Rockies
    [-20, -69, 24, 130, 0.1],  // Andes
  ];
  for (const [lat, lon, rx, ry, rot] of ridges) {
    const [px, py] = geoToPx(lat, lon, width, height);
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2);
    ctx.fill();
  }

  // Polar ice caps (Arctic & Antarctica)
  ctx.fillStyle = '#eef6ff';
  ctx.fillRect(0, 0, width, Math.round(height * 0.045));
  ctx.fillRect(0, Math.round(height * 0.91), width, Math.round(height * 0.09));

  // Subtle aviation lat/lon graticule
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.lineWidth = 1;
  for (let lat = -75; lat <= 75; lat += 15) {
    const [, py] = geoToPx(lat, 0, width, height);
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(width, py);
    ctx.stroke();
  }
  for (let lon = -165; lon <= 165; lon += 15) {
    const [px] = geoToPx(0, lon, width, height);
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 8;
  return texture;
}

// Generate repeating procedural terrain micro-relief bump texture
export function createProceduralBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 4 + Math.random() * 18;
    const shade = Math.round(105 + Math.random() * 50);
    ctx.fillStyle = `rgba(${shade}, ${shade}, ${shade}, 0.25)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(24, 12);
  return texture;
}

// Generate procedural Clouds Texture
export function createProceduralCloudsTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  for (let i = 0; i < 160; i++) {
    const cx = Math.random() * canvas.width;
    const cy = 90 + Math.random() * (canvas.height - 180);
    const rx = 55 + Math.random() * 170;
    const ry = 18 + Math.random() * 48;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, (Math.random() - 0.5) * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  const drawSpiral = (sx: number, sy: number) => {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
    ctx.lineWidth = 18;
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 4; a += 0.2) {
      const r = a * 20;
      const x = sx + Math.cos(a) * r;
      const y = sy + Math.sin(a) * r * 0.6;
      if (a === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };
  drawSpiral(640, 440);
  drawSpiral(1500, 610);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

// Curved 160km x 160km Local Earth Surface Patch at exact EARTH_RADIUS
// Eliminates global SphereGeometry ~480m chord sagitta near runways and low-altitude flight
export interface LocalEarthSurfacePatch {
  mesh: THREE.Mesh;
  updatePatch: (latDeg: number, lonDeg: number, originPos: THREE.Vector3) => void;
}

export function createLocalEarthSurfacePatch(
  earthTexture: THREE.Texture,
  bumpTexture: THREE.Texture
): LocalEarthSurfacePatch {
  const segs = 48;
  const patchSizeMeters = 160000; // 160km x 160km high-precision horizon patch
  const halfSize = patchSizeMeters / 2;

  const geometry = new THREE.PlaneGeometry(patchSizeMeters, patchSizeMeters, segs, segs);
  const material = new THREE.MeshStandardMaterial({
    map: earthTexture,
    bumpMap: bumpTexture,
    bumpScale: 14,
    roughness: 0.72,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'local_earth_patch';
  mesh.frustumCulled = false;

  const posAttr = geometry.attributes.position as THREE.BufferAttribute;
  const normAttr = geometry.attributes.normal as THREE.BufferAttribute;
  const uvAttr = geometry.attributes.uv as THREE.BufferAttribute;

  const _centerNormal = new THREE.Vector3();
  const _north = new THREE.Vector3();
  const _east = new THREE.Vector3();
  const _worldPt = new THREE.Vector3();

  let lastSnapLat = NaN;
  let lastSnapLon = NaN;

  const updatePatch = (latDeg: number, lonDeg: number, originPos: THREE.Vector3) => {
    // Recompute curved sphere vertices only when jet moves > 4km from previous patch center
    const needRebuild =
      Number.isNaN(lastSnapLat) ||
      Math.abs(latDeg - lastSnapLat) > 0.04 ||
      Math.abs(lonDeg - lastSnapLon) > 0.04;

    if (needRebuild) {
      lastSnapLat = latDeg;
      lastSnapLon = lonDeg;
    }

    const snapLat = lastSnapLat;
    const snapLon = lastSnapLon;

    const snapPhi = (90 - snapLat) * THREE.MathUtils.DEG2RAD;
    const snapTheta = (snapLon + 180) * THREE.MathUtils.DEG2RAD;

    _centerNormal.set(
      -Math.sin(snapPhi) * Math.cos(snapTheta),
      Math.cos(snapPhi),
      Math.sin(snapPhi) * Math.sin(snapTheta)
    ).normalize();

    const northPole = new THREE.Vector3(0, 1, 0);
    _north.copy(northPole).sub(_centerNormal.clone().multiplyScalar(northPole.dot(_centerNormal)));
    if (_north.lengthSq() < 1e-6) {
      _north.set(0, 0, -1);
    } else {
      _north.normalize();
    }
    _east.copy(_north).cross(_centerNormal).normalize();

    const cols = segs + 1;
    const step = patchSizeMeters / segs;

    for (let iy = 0; iy < cols; iy++) {
      const nOff = halfSize - iy * step; // +North to -South
      for (let ix = 0; ix < cols; ix++) {
        const eOff = -halfSize + ix * step; // -West to +East
        const idx = iy * cols + ix;

        // Tangent point pushed onto sphere at exact EARTH_RADIUS
        _worldPt
          .copy(_centerNormal)
          .multiplyScalar(EARTH_RADIUS)
          .addScaledVector(_east, eOff)
          .addScaledVector(_north, nOff)
          .normalize()
          .multiplyScalar(EARTH_RADIUS);

        // Position in floating-origin world space (relative to aircraft physics.position)
        posAttr.setXYZ(
          idx,
          _worldPt.x - originPos.x,
          _worldPt.y - originPos.y,
          _worldPt.z - originPos.z
        );

        const ux = _worldPt.x / EARTH_RADIUS;
        const uy = Math.max(-1, Math.min(1, _worldPt.y / EARTH_RADIUS));
        const uz = _worldPt.z / EARTH_RADIUS;
        normAttr.setXYZ(idx, ux, uy, uz);

        if (needRebuild) {
          const vLat = Math.asin(uy) * THREE.MathUtils.RAD2DEG;
          let vLon = Math.atan2(-uz, ux) * THREE.MathUtils.RAD2DEG;
          // Unwrap longitude continuity relative to snapLon to prevent antimeridian seam
          while (vLon - snapLon > 180) vLon -= 360;
          while (vLon - snapLon < -180) vLon += 360;
          const u = (vLon + 180) / 360;
          const v = (vLat + 90) / 180;
          uvAttr.setXY(idx, u, v);
        }
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    if (needRebuild) {
      uvAttr.needsUpdate = true;
    }
  };

  return { mesh, updatePatch };
}

// Atmosphere Glow Shader with logarithmic depth buffer chunks — exact 100 km Kármán Line boundary
export function createAtmosphereGlowMesh(): THREE.Group & {
  userData: { setOpacity?: (alpha: number) => void };
} {
  const group = new THREE.Group();
  group.name = 'atmosphere_glow';

  const uOpacity = { value: 1.0 };

  const vertexShader = `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec3 vNormal;
    varying vec3 vWorldPosition;
    void main() {
      vNormal = normalize(normalMatrix * normal);
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldPosition = worldPos.xyz;
      gl_Position = projectionMatrix * viewMatrix * worldPos;
      #include <logdepthbuf_vertex>
    }
  `;

  const outerFragmentShader = `
    #include <common>
    #include <logdepthbuf_pars_fragment>
    uniform float uOpacity;
    varying vec3 vNormal;
    varying vec3 vWorldPosition;
    void main() {
      #include <logdepthbuf_fragment>
      vec3 viewDirection = normalize(vWorldPosition - cameraPosition);
      float fresnel = 1.0 - max(0.0, dot(normalize(-vNormal), viewDirection));
      float intensity = pow(fresnel, 3.8);
      vec3 atmosphereColor = vec3(0.24, 0.68, 1.0);
      gl_FragColor = vec4(atmosphereColor, intensity * 0.9 * uOpacity);
    }
  `;

  const outerMaterial = new THREE.ShaderMaterial({
    uniforms: { uOpacity },
    vertexShader,
    fragmentShader: outerFragmentShader,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
  });

  // Exact 100 km Kármán atmosphere boundary sphere (EARTH_RADIUS + 100,000m)
  const outerGeo = new THREE.SphereGeometry(EARTH_RADIUS + ATMOSPHERE_ALTITUDE_METERS, 64, 64);
  const outerMesh = new THREE.Mesh(outerGeo, outerMaterial);
  outerMesh.name = 'karman_100km_atmosphere';
  outerMesh.frustumCulled = false;
  group.add(outerMesh);

  // Subtle 45 km stratospheric blue limb band for richer multi-layer scattering
  const innerMaterial = new THREE.ShaderMaterial({
    uniforms: { uOpacity },
    vertexShader,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vWorldPosition;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 viewDirection = normalize(vWorldPosition - cameraPosition);
        float fresnel = 1.0 - max(0.0, dot(normalize(-vNormal), viewDirection));
        float intensity = pow(fresnel, 4.6);
        gl_FragColor = vec4(0.4, 0.8, 1.0, intensity * 0.42 * uOpacity);
      }
    `,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
  });
  const innerGeo = new THREE.SphereGeometry(EARTH_RADIUS + 45000, 64, 64);
  const innerMesh = new THREE.Mesh(innerGeo, innerMaterial);
  innerMesh.frustumCulled = false;
  group.add(innerMesh);

  group.userData.setOpacity = (alpha: number) => {
    uOpacity.value = Math.max(0, Math.min(1, alpha));
  };

  return group;
}

// 3D Physical Rayleigh + Mie Atmospheric Scattering Sky Dome + Drifting Tropospheric Cloud Band
export function createSkyDomeMesh(): {
  mesh: THREE.Mesh;
  update: (
    earthUp: THREE.Vector3,
    sunDir: THREE.Vector3,
    altitudeMeters: number,
    timeOfDay: 'noon' | 'sunset' | 'night',
    mapBgActive: boolean,
    elapsedSec?: number
  ) => void;
} {
  const uniforms = {
    uEarthUp: { value: new THREE.Vector3(0, 1, 0) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.75, 0.35).normalize() },
    uTime: { value: 0 },
    uSpaceRatio: { value: 0 },
    uMapBgActive: { value: 1 },
    uZenithColor: { value: new THREE.Color('#0c3370') },
    uHorizonColor: { value: new THREE.Color('#9ed0f8') },
    uSunGlowColor: { value: new THREE.Color('#fff5d6') },
    uCloudIntensity: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uEarthUp;
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uSpaceRatio;
      uniform float uMapBgActive;
      uniform vec3 uZenithColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunGlowColor;
      uniform float uCloudIntensity;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbmClouds(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise2D(p);
          p = p * 2.03 + vec2(11.3, 7.1);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 dir = normalize(vDir);
        vec3 up = normalize(uEarthUp);
        vec3 sun = normalize(uSunDir);

        float elev = dot(dir, up);
        float skyMix = smoothstep(-0.01, 0.52, elev);
        vec3 spaceBlack = vec3(0.008, 0.014, 0.035);

        // Rayleigh base gradient + Mie solar aureole & disk
        vec3 baseSky = mix(uHorizonColor, uZenithColor, skyMix);
        float sunCos = max(0.0, dot(dir, sun));
        float mieHalo = pow(sunCos, 10.0) * 0.32 + pow(sunCos, 96.0) * 0.65;
        float sunDisk = smoothstep(0.99935, 0.99985, dot(dir, sun));
        vec3 scatteredSky = baseSky + uSunGlowColor * (mieHalo * (1.0 - uSpaceRatio * 0.72) + sunDisk * 1.45);

        // Procedural tropospheric clouds projected onto tangent dome above horizon
        if (elev > 0.015 && uCloudIntensity > 0.01 && uSpaceRatio < 0.85) {
          vec3 refNorth = abs(up.y) < 0.99 ? normalize(cross(vec3(0.0, 1.0, 0.0), up)) : vec3(1.0, 0.0, 0.0);
          vec3 refEast = normalize(cross(up, refNorth));
          vec2 skyPlane = vec2(dot(dir, refEast), dot(dir, refNorth)) / max(0.14, elev + 0.06);
          float cloudSample = fbmClouds(skyPlane * 1.65 + vec2(uTime * 0.008, uTime * 0.003));
          float cloudMask = smoothstep(0.50, 0.76, cloudSample) * smoothstep(0.015, 0.16, elev) * (1.0 - smoothstep(0.55, 0.95, elev));
          vec3 cloudCol = mix(vec3(0.94, 0.97, 1.0), uSunGlowColor, pow(sunCos, 3.0) * 0.35);
          scatteredSky = mix(scatteredSky, cloudCol, cloudMask * 0.58 * uCloudIntensity * (1.0 - uSpaceRatio));
        }

        vec3 finalSky = mix(scatteredSky, spaceBlack, uSpaceRatio);

        if (uMapBgActive > 0.5) {
          // Keep Google Maps terrain crisp below the horizon with a natural atmospheric band right at horizon
          float skyAlpha = smoothstep(-0.006, 0.085, elev);
          float spaceFade = mix(1.0, 0.78, uSpaceRatio * smoothstep(0.05, 0.35, elev));
          gl_FragColor = vec4(finalSky, skyAlpha * spaceFade);
        } else {
          gl_FragColor = vec4(finalSky, 1.0);
        }
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1200000, 48, 32), material);
  mesh.name = 'sky_dome';
  mesh.frustumCulled = false;

  const update = (
    earthUp: THREE.Vector3,
    sunDir: THREE.Vector3,
    altitudeMeters: number,
    timeOfDay: 'noon' | 'sunset' | 'night',
    mapBgActive: boolean,
    elapsedSec: number = 0
  ) => {
    uniforms.uEarthUp.value.copy(earthUp).normalize();
    uniforms.uSunDir.value.copy(sunDir).normalize();
    uniforms.uTime.value = elapsedSec;
    // Smooth transition into black outer space at exact 100 km Kármán line
    const spaceRatio = Math.max(0, Math.min(1, (altitudeMeters - 15000) / (ATMOSPHERE_ALTITUDE_METERS - 15000)));
    uniforms.uSpaceRatio.value = Math.pow(spaceRatio, 0.85);
    uniforms.uMapBgActive.value = mapBgActive ? 1.0 : 0.0;

    if (timeOfDay === 'noon') {
      uniforms.uZenithColor.value.set('#0b3270');
      uniforms.uHorizonColor.value.set('#9fd2f9');
      uniforms.uSunGlowColor.value.set('#fff4d2');
      uniforms.uCloudIntensity.value = 1.0;
    } else if (timeOfDay === 'sunset') {
      uniforms.uZenithColor.value.set('#1e1b4b');
      uniforms.uHorizonColor.value.set('#ea7648');
      uniforms.uSunGlowColor.value.set('#ff9b42');
      uniforms.uCloudIntensity.value = 0.85;
    } else {
      uniforms.uZenithColor.value.set('#020617');
      uniforms.uHorizonColor.value.set('#0f172a');
      uniforms.uSunGlowColor.value.set('#64748b');
      uniforms.uCloudIntensity.value = 0.15;
    }
  };

  return { mesh, update };
}

// Create Distant Starfield at 16,000,000m - 20,000,000m with pixel stars
export function createStarfield(): THREE.Points {
  const starsCount = 2600;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(starsCount * 3);
  const colors = new Float32Array(starsCount * 3);

  for (let i = 0; i < starsCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(Math.random() * 2 - 1);
    const radius = 16000000 + Math.random() * 4000000;

    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta);
    positions[i * 3 + 2] = radius * Math.cos(phi);

    const tint = Math.random();
    if (tint > 0.8) {
      colors[i * 3] = 0.8; colors[i * 3 + 1] = 0.9; colors[i * 3 + 2] = 1.0;
    } else if (tint < 0.2) {
      colors[i * 3] = 1.0; colors[i * 3 + 1] = 0.85; colors[i * 3 + 2] = 0.6;
    } else {
      colors[i * 3] = 0.95; colors[i * 3 + 1] = 0.95; colors[i * 3 + 2] = 0.95;
    }
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: 2.0,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

// Create 1:1 Meter-Scale Drone Targets & Supersonic Challenge Rings in Taiwan, Japan & Equatorial airspace
export function createEarthAirSpaceEntities(): {
  droneTargets: DroneTarget[];
  droneGroup: THREE.Group;
  waypointRings: WaypointRing[];
  ringGroup: THREE.Group;
} {
  const droneTargets: DroneTarget[] = [];
  const droneGroup = new THREE.Group();
  droneGroup.name = 'target_drones';

  const waypointRings: WaypointRing[] = [];
  const ringGroup = new THREE.Group();
  ringGroup.name = 'waypoint_rings';

  const droneMaterial = new THREE.MeshStandardMaterial({
    color: '#ff3344',
    metalness: 0.75,
    roughness: 0.25,
    emissive: '#660011',
  });

  // Targets around Taiwan RCTP (25.08°N, 121.23°E) ahead along 053° climbout + Tokyo RJTT + US/Europe
  const rctpCenter = latLonToVector3(25.0797, 121.2342, 0);
  const rctpNorm = rctpCenter.clone().normalize();
  const rctpQ = buildSurfaceHeadingQuaternion(rctpNorm, 53);
  const rctpFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(rctpQ);
  const rctpRight = new THREE.Vector3(1, 0, 0).applyQuaternion(rctpQ);

  const droneGeos: { pos: THREE.Vector3 }[] = [
    { pos: rctpCenter.clone().addScaledVector(rctpFwd, 4200).addScaledVector(rctpRight, -350).normalize().multiplyScalar(EARTH_RADIUS + 3800) },
    { pos: rctpCenter.clone().addScaledVector(rctpFwd, 7400).addScaledVector(rctpRight, 550).normalize().multiplyScalar(EARTH_RADIUS + 4100) },
    { pos: rctpCenter.clone().addScaledVector(rctpFwd, 10800).addScaledVector(rctpRight, -700).normalize().multiplyScalar(EARTH_RADIUS + 4300) },
    { pos: rctpCenter.clone().addScaledVector(rctpFwd, 14500).addScaledVector(rctpRight, 850).normalize().multiplyScalar(EARTH_RADIUS + 3900) },
    { pos: latLonToVector3(25.25, 121.48, 3200) },
    { pos: latLonToVector3(25.35, 121.62, 4200) },
    { pos: latLonToVector3(25.02, 121.05, 2900) },
    { pos: latLonToVector3(25.45, 121.75, 4800) },
    { pos: latLonToVector3(35.59, 139.84, 2600) },
    { pos: latLonToVector3(35.48, 139.72, 3500) },
  ];

  droneGeos.forEach((cfg, i) => {
    const droneMesh = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(14, 4, 16), droneMaterial);
    const wings = new THREE.Mesh(new THREE.BoxGeometry(24, 1.2, 6), droneMaterial);
    const ringMarker = new THREE.Mesh(
      new THREE.TorusGeometry(22, 0.8, 8, 24),
      new THREE.MeshBasicMaterial({ color: '#ff3333', wireframe: true })
    );
    droneMesh.add(body, wings, ringMarker);
    droneMesh.position.copy(cfg.pos);
    droneMesh.lookAt(0, 0, 0);
    droneMesh.frustumCulled = false;
    droneGroup.add(droneMesh);

    droneTargets.push({
      id: i,
      position: { x: cfg.pos.x, y: cfg.pos.y, z: cfg.pos.z },
      health: 100,
      maxHealth: 100,
      radius: 18,
      active: true,
    });
  });

  // 16 Large 110m-diameter Supersonic Aerobatic Rings (55m radius)
  const ringGeo = new THREE.TorusGeometry(55, 2.2, 12, 32);
  const ringMat = new THREE.MeshStandardMaterial({
    color: '#00ffcc',
    emissive: '#006655',
    metalness: 0.5,
    roughness: 0.3,
  });

  const ringDefs: { pos: THREE.Vector3; lookDir: THREE.Vector3 }[] = [];

  // 8 sequential high-altitude rings ahead of initial RCTP 3800m spawn along 053 deg
  for (let i = 0; i < 8; i++) {
    const distAhead = 2200 + i * 1600;
    const altClimb = 3750 + Math.cos(i * 0.5) * 260;
    const lateral = Math.sin(i * 0.6) * 280;
    const raw = rctpCenter.clone().addScaledVector(rctpFwd, distAhead).addScaledVector(rctpRight, lateral);
    const pos = raw.normalize().multiplyScalar(EARTH_RADIUS + altClimb);
    ringDefs.push({ pos, lookDir: rctpFwd.clone() });
  }

  // 8 departure rings climbing out from RCTP runway threshold
  for (let i = 0; i < 8; i++) {
    const distAhead = 2800 + i * 1400;
    const altClimb = 350 + i * 240;
    const lateral = Math.sin(i * 0.7) * 260;
    const raw = rctpCenter
      .clone()
      .addScaledVector(rctpFwd, distAhead)
      .addScaledVector(rctpRight, lateral);
    const pos = raw.normalize().multiplyScalar(EARTH_RADIUS + altClimb);
    ringDefs.push({ pos, lookDir: rctpFwd.clone() });
  }

  ringDefs.forEach((def, i) => {
    const ringMesh = new THREE.Mesh(ringGeo, ringMat.clone());
    ringMesh.position.copy(def.pos);
    ringMesh.lookAt(def.pos.clone().add(def.lookDir));
    ringMesh.frustumCulled = false;
    ringGroup.add(ringMesh);

    waypointRings.push({
      id: i,
      position: { x: def.pos.x, y: def.pos.y, z: def.pos.z },
      radius: 58,
      passed: false,
      rotationY: 0,
    });
  });

  return { droneTargets, droneGroup, waypointRings, ringGroup };
}
