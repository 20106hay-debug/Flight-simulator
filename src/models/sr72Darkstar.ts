import * as THREE from 'three';
import { AircraftConfig } from '../types/flight';
import { getAircraftProfile } from '../data/aircraftConfigs';
import {
  AircraftMeshBundle,
  applyLuminousExhaustBlending,
  buildCockpitDetailGroup,
  computeStabilatorPitchAngle,
  createAircraftExternalLightsSystem,
  createAnimatedLandingGear,
  createRealisticExhaustSystem,
  getAircraftSurfacePbrMaps,
  getTitaniumHeatTintTexture,
} from './jetShared';
import {
  createDarkstarThermalTileTextureHiRes,
  normalizeExtrudeWingUvs,
} from './aircraftMaterials';

/**
 * Compute SR-72 Darkstar hypersonic Plasma Sheath aerodynamic heating intensity [0..1]
 * strictly above Mach 4.5, surging toward full incandescent plasma at Mach 6.0+.
 */
export function computePlasmaHeatIntensity(
  mach: number,
  startMach: number = getAircraftProfile('darkstar').vfxThresholds.plasmaGlowStartMach,
  airDensityRatio?: number
): number {
  const safeMach = Number.isFinite(mach) ? mach : 0;
  if (safeMach <= startMach) return 0;
  const rawMachHeat = Math.max(0, Math.min(1, (safeMach - startMach) / 1.4));
  if (airDensityRatio === undefined || !Number.isFinite(airDensityRatio)) {
    return Number(rawMachHeat.toFixed(4));
  }
  const safeRho = Math.max(0, airDensityRatio);
  // Smoothly fade plasma sheath in mesosphere/vacuum (> ~55-75 km) where air molecules vanish
  const atmoFade = Math.max(0, Math.min(1, (safeRho - 2.5e-5) / 4.5e-4));
  return Number((rawMachHeat * atmoFade).toFixed(4));
}

/**
 * Custom GLSL Hypersonic Aerodynamic Plasma Sheath Shader (> Mach 4.5):
 * Renders dark crimson -> incandescent orange-amber -> white-hot stagnation glow
 * along the needle nose, chined delta leading edges, and TBCC intake lips.
 */
export const PlasmaSheathShader = {
  uniforms: {
    uTime: { value: 0 },
    uMach: { value: 0 },
    uHeatIntensity: { value: 0 },
  },
  vertexShader: `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec2 vUv;
    varying vec3 vNormalView;
    varying vec3 vViewDir;

    void main() {
      vUv = uv;
      vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
      vNormalView = normalize(normalMatrix * normal);
      vViewDir = normalize(-mvPos.xyz);
      gl_Position = projectionMatrix * mvPos;
      #include <logdepthbuf_vertex>
    }
  `,
  fragmentShader: `
    #include <common>
    #include <logdepthbuf_pars_fragment>
    varying vec2 vUv;
    varying vec3 vNormalView;
    varying vec3 vViewDir;

    uniform float uTime;
    uniform float uMach;
    uniform float uHeatIntensity;

    float hash21(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 34.5);
      return fract(p.x * p.y);
    }

    float noise2(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
        mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    void main() {
      #include <logdepthbuf_fragment>
      if (uHeatIntensity <= 0.004) discard;

      float flow = uTime * (12.0 + uMach * 3.5);
      float n1 = noise2(vec2(vUv.x * 10.0, vUv.y * 14.0 - flow));
      float n2 = noise2(vec2(vUv.x * 22.0 + 3.1, vUv.y * 26.0 - flow * 1.4));
      float plasmaRipples = 0.55 * n1 + 0.45 * n2;

      float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
      float edgeFeather = pow(clamp(ndotv, 0.0, 1.0), 1.85);
      float edgeFade = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.80, 1.0, vUv.y));

      vec3 darkCrimson = vec3(0.45, 0.025, 0.015);
      vec3 redOrange = vec3(0.92, 0.14, 0.015);
      vec3 orangeAmber = vec3(1.0, 0.42, 0.06);
      vec3 ionViolet = vec3(0.56, 0.68, 1.0);

      float heat = clamp(uHeatIntensity * (0.72 + 0.42 * plasmaRipples), 0.0, 1.0);
      vec3 col = mix(darkCrimson, redOrange, smoothstep(0.10, 0.55, heat));
      col = mix(col, orangeAmber, smoothstep(0.55, 0.92, heat));
      float ionMix = smoothstep(5.2, 6.6, uMach) * (1.0 - edgeFeather) * 0.24;
      col = mix(col, ionViolet, ionMix);

      float alpha = clamp(heat * (0.18 + 0.82 * edgeFeather) * edgeFade * 0.44, 0.0, 0.48);
      if (alpha < 0.008) discard;
      gl_FragColor = vec4(col, alpha);
    }
  `,
};

/**
 * High-temp 1024x1024 Matte Iron-Ball Black Carbon/Titanium Thermal Tile Texture.
 */
export function createDarkstarThermalTileTexture(baseHex: string = '#14161a'): THREE.Texture {
  return createDarkstarThermalTileTextureHiRes(baseHex);
}

/**
 * Staggered Thermal Protection Tile Seam Bump Map (linear NoColorSpace).
 */
export function createDarkstarThermalBumpTexture(): THREE.Texture {
  return getAircraftSurfacePbrMaps('thermal-tiles').bumpMap;
}

export function createDarkstarThermalRoughnessTexture(): THREE.Texture {
  return getAircraftSurfacePbrMaps('thermal-tiles').roughnessMap;
}

/**
 * Build 1:1 24.0m Lockheed Martin SR-72 Darkstar Hypersonic Waverider:
 * - Needle-sharp chined delta-wing lifting body with zero steps
 * - Flush heat-resistant quartz cockpit canopy integrated into upper fuselage spine
 * - Dual under-wing TBCC intakes with variable compression ramps
 * - Inward-canted twin vertical stabilizers + wide rectangular scramjet/turbine nozzles
 * - Matte iron-ball black thermal tile coating + oxidized purple-gold titanium leading edges
 * - Custom GLSL Plasma Sheath aerodynamic heating glow above Mach 4.5 + long blue ion plume
 */
export function buildSr72DarkstarMesh(
  paintSchemeIndex: number,
  config: AircraftConfig
): AircraftMeshBundle {
  const group = new THREE.Group();
  group.name = 'fighter_darkstar';

  const paint = config.paintSchemes[paintSchemeIndex] || config.paintSchemes[0];
  const tileTex = createDarkstarThermalTileTexture(paint.hullColor);
  const tilePbr = getAircraftSurfacePbrMaps('thermal-tiles');
  const nozzlePbr = getAircraftSurfacePbrMaps('titanium-nozzle');
  const heatTintTex = getTitaniumHeatTintTexture();

  // Matte low-reflectance Iron-Ball Paint + Thermal Tiles with metallic corner fasteners & normal relief
  const hullMat = new THREE.MeshPhysicalMaterial({
    map: tileTex,
    normalMap: tilePbr.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    bumpMap: tilePbr.bumpMap,
    bumpScale: 0.03,
    roughnessMap: tilePbr.roughnessMap,
    metalnessMap: tilePbr.metalnessMap,
    color: '#ffffff',
    metalness: 1.0,
    roughness: 1.0,
    clearcoat: 0.08,
    clearcoatRoughness: 0.72,
    envMapIntensity: 0.74,
  });

  // Heat-oxidized dark purple-gold titanium leading edges & intake lips
  const dsTiThermalUniforms = {
    uHeatLevel: { value: 0 },
  };
  const oxidizedTiMat = new THREE.MeshPhysicalMaterial({
    map: heatTintTex,
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    bumpMap: nozzlePbr.bumpMap,
    bumpScale: 0.015,
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    color: paintSchemeIndex === 0 ? '#d8c2dc' : paint.accentColor,
    metalness: 1.0,
    roughness: 1.0,
    iridescence: 0.72,
    iridescenceIOR: 1.5,
    clearcoat: 0.24,
    envMapIntensity: 1.52,
  });
  oxidizedTiMat.onBeforeCompile = (shader) => {
    shader.uniforms.uHeatLevel = dsTiThermalUniforms.uHeatLevel;
    shader.vertexShader =
      `varying vec3 vDsGeoNormal;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvDsGeoNormal = normal;`
      );
    shader.fragmentShader =
      `varying vec3 vDsGeoNormal;\nuniform float uHeatLevel;\n` +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uHeatLevel > 0.01) {
          float fwdStag = 0.42 + 0.58 * pow(clamp(-normalize(vDsGeoNormal).z * 0.5 + 0.5, 0.0, 1.0), 1.4);
          float tLoc = clamp(uHeatLevel * fwdStag, 0.0, 1.0);
          vec3 col = mix(vec3(0.08, 0.003, 0.003), vec3(0.46, 0.02, 0.006), smoothstep(0.05, 0.42, tLoc));
          col = mix(col, vec3(0.95, 0.19, 0.015), smoothstep(0.42, 0.82, tLoc));
          col = mix(col, vec3(1.00, 0.38, 0.04), smoothstep(0.82, 1.00, tLoc));
          float gain = 0.25 + pow(tLoc, 1.55) * 1.65;
          totalEmissiveRadiance += col * gain * (0.82 + 0.18 * clamp(dot(diffuseColor.rgb, vec3(0.35)) * 2.4, 0.0, 1.0));
        }`
      );
  };
  oxidizedTiMat.customProgramCacheKey = () => 'darkstar-ti-blackbody-v1';

  const nozzleMat = new THREE.MeshStandardMaterial({
    map: heatTintTex,
    normalMap: nozzlePbr.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: nozzlePbr.roughnessMap,
    metalnessMap: nozzlePbr.metalnessMap,
    color: '#c8d2de',
    metalness: 1.0,
    roughness: 1.0,
    envMapIntensity: 1.5,
  });

  const intakeDarkMat = new THREE.MeshStandardMaterial({
    color: '#040609',
    roughness: 0.94,
    metalness: 0.1,
  });

  // Flush heat-resistant quartz glass canopy
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: paint.canopyColor || '#263442',
    metalness: 0.24,
    roughness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 2.0,
    transparent: true,
    opacity: 0.62,
    side: THREE.DoubleSide,
  });

  const cockpitOccludingMeshes: THREE.Object3D[] = [];

  // 1. Needle-Sharp Waverider Lifting Body & Blended Cranked-Delta Planform (24.0m length: -12.0m..+12.0m, 13.8m span)
  const waveriderShape = new THREE.Shape();
  waveriderShape.moveTo(0, -12.05);     // Needle spear tip
  waveriderShape.lineTo(0.46, -9.15);   // Sharp forebody chine
  waveriderShape.lineTo(1.38, -4.65);   // Mid-chine shoulder
  waveriderShape.lineTo(2.38, -0.45);   // Strake-to-wing blend
  waveriderShape.lineTo(6.88, 7.05);    // Cranked-delta wingtip leading edge
  waveriderShape.lineTo(6.62, 9.05);    // Cropped swept tip
  waveriderShape.lineTo(2.68, 9.72);    // Outboard elevon hinge
  waveriderShape.lineTo(2.14, 10.65);   // Rectangular scramjet nozzle outer shroud
  waveriderShape.lineTo(0.0, 9.55);     // Center boat-tail notch
  waveriderShape.lineTo(-2.14, 10.65);
  waveriderShape.lineTo(-2.68, 9.72);
  waveriderShape.lineTo(-6.62, 9.05);
  waveriderShape.lineTo(-6.88, 7.05);
  waveriderShape.lineTo(-2.38, -0.45);
  waveriderShape.lineTo(-1.38, -4.65);
  waveriderShape.lineTo(-0.46, -9.15);
  waveriderShape.closePath();

  const deckGeo = new THREE.ExtrudeGeometry(waveriderShape, {
    depth: 0.28,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.16,
    bevelSegments: 2,
  });
  deckGeo.rotateX(Math.PI / 2);
  const deckPos = deckGeo.getAttribute('position');
  for (let i = 0; i < deckPos.count; i++) {
    const px = deckPos.getX(i);
    const py = deckPos.getY(i);
    const pz = deckPos.getZ(i);
    const noseTaper = pz < -7.5 ? Math.max(0.24, 1.0 - ((-7.5 - pz) / 4.8) * 0.76) : 1.0;
    const spanTaper = Math.abs(px) > 2.4 ? Math.max(0.30, 1.0 - ((Math.abs(px) - 2.4) / 4.8) * 0.70) : 1.0;
    deckPos.setY(i, py * noseTaper * spanTaper);
  }
  deckPos.needsUpdate = true;
  deckGeo.computeVertexNormals();
  normalizeExtrudeWingUvs(deckGeo, 3.6);
  const waveriderDeck = new THREE.Mesh(deckGeo, hullMat);
  waveriderDeck.position.set(0, 0.14, 0);
  group.add(waveriderDeck);

  // 2. Continuous Sculpted Dorsal Lifting Spine + Needle Nose Cone
  const spinePts = [
    new THREE.Vector2(0.004, -12.05),
    new THREE.Vector2(0.26, -10.20),
    new THREE.Vector2(0.62, -7.20),
    new THREE.Vector2(1.04, -3.40),
    new THREE.Vector2(1.24, 1.20),
    new THREE.Vector2(1.10, 5.60),
    new THREE.Vector2(0.72, 8.80),
    new THREE.Vector2(0.22, 10.20),
  ];
  const spineGeo = new THREE.LatheGeometry(spinePts, 24);
  spineGeo.rotateX(Math.PI / 2);
  spineGeo.scale(1.28, 0.48, 1.0);
  const dorsalSpine = new THREE.Mesh(spineGeo, hullMat);
  dorsalSpine.position.set(0, 0.10, 0);
  group.add(dorsalSpine);

  const noseTipGeo = new THREE.ConeGeometry(0.30, 3.2, 18);
  noseTipGeo.rotateX(-Math.PI / 2);
  noseTipGeo.scale(1.24, 0.45, 1.0);
  const noseTip = new THREE.Mesh(noseTipGeo, oxidizedTiMat);
  noseTip.position.set(0, 0.10, -10.65);
  group.add(noseTip);

  // 3. Flush Heat-Resistant Quartz Canopy integrated seamlessly into Spine
  const canopyGeo = new THREE.SphereGeometry(0.92, 18, 12);
  canopyGeo.scale(0.84, 0.34, 2.85);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.set(0, 0.60, -3.88);
  const canopyFrame = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 4.4), hullMat);
  canopyFrame.position.set(0, 0.68, -3.88);
  group.add(canopy, canopyFrame);
  cockpitOccludingMeshes.push(canopy, canopyFrame);

  const dsCockpit = buildCockpitDetailGroup({
    position: new THREE.Vector3(0, 0.48, -3.88),
    scale: 0.78,
    hudColorHex: '#38bdf8',
    mfdColorHex: '#38bdf8',
    visorColorHex: '#0284c7',
    helmetColorHex: '#1e293b',
    sidestick: false,
    wideCombiner: true,
    lowProfileCanopy: true,
    canopyOpticsPreset: 'hypersonic-quartz',
  });
  group.add(dsCockpit.detailGroup);
  cockpitOccludingMeshes.push(...dsCockpit.occludingMeshes);

  // 4. Oxidized Titanium Leading Edges + Chine Seams + Elevons + Conformal TBCC Intakes + Wide Rectangular Nozzles
  const elevonPivots: { side: number; pivot: THREE.Group }[] = [];
  const intakeRampPivots: THREE.Group[] = [];

  const tbccShape = new THREE.Shape();
  tbccShape.moveTo(-0.82, -0.34);
  tbccShape.lineTo(0.82, -0.34);
  tbccShape.lineTo(0.74, 0.34);
  tbccShape.lineTo(-0.74, 0.34);
  tbccShape.closePath();
  const tbccNacelleGeo = new THREE.ExtrudeGeometry(tbccShape, {
    depth: 9.75,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  normalizeExtrudeWingUvs(tbccNacelleGeo, 3.2);

  for (const side of [-1, 1]) {
    // Crisp waverider forebody chine seam strip
    const chineSeam = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.075, 7.6), oxidizedTiMat);
    chineSeam.name = side < 0 ? 'darkstar_chine_seam_left' : 'darkstar_chine_seam_right';
    chineSeam.position.set(side * 1.18, 0.08, -5.15);
    chineSeam.rotation.y = side * 0.21;
    group.add(chineSeam);

    // High-temp oxidized purple-gold titanium leading edge strip
    const leadEdge = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.12, 8.65), oxidizedTiMat);
    leadEdge.position.set(side * 4.62, 0.03, 3.35);
    leadEdge.rotation.y = side * 0.535;
    group.add(leadEdge);

    // Trailing-edge Elevons (matte iron-ball coating with thin oxidized titanium trailing lip)
    const elevPivot = new THREE.Group();
    elevPivot.name = side < 0 ? 'horizontal_stabilator_left' : 'horizontal_stabilator_right';
    elevPivot.position.set(side * 4.40, 0.0, 9.38);
    elevPivot.rotation.y = side * -0.14;
    const elevMesh = new THREE.Mesh(new THREE.BoxGeometry(3.45, 0.12, 1.12), hullMat);
    elevMesh.position.set(0, 0, 0.34);
    const elevTrim = new THREE.Mesh(new THREE.BoxGeometry(3.42, 0.08, 0.14), oxidizedTiMat);
    elevTrim.position.set(0, 0, 0.86);
    elevPivot.add(elevMesh, elevTrim);
    group.add(elevPivot);
    elevonPivots.push({ side, pivot: elevPivot });

    // Dual Conformal Under-Wing TBCC Engine Nacelles & Variable Intake Ramps
    const nx = side * 1.56;
    const intakeGroup = new THREE.Group();
    intakeGroup.name = side < 0 ? 'darkstar_intake_left' : 'darkstar_intake_right';
    intakeGroup.position.set(nx, -0.12, 5.45);

    const nacelleBox = new THREE.Mesh(tbccNacelleGeo, hullMat);
    nacelleBox.position.set(0, 0, -4.88);
    const dorsalHumpGeo = new THREE.CylinderGeometry(0.62, 0.74, 8.2, 16);
    dorsalHumpGeo.rotateX(Math.PI / 2);
    dorsalHumpGeo.scale(1.18, 0.54, 1.0);
    const dorsalHump = new THREE.Mesh(dorsalHumpGeo, hullMat);
    dorsalHump.position.set(0, 0.34, 0.3);

    const intakeLip = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.14, 0.78), oxidizedTiMat);
    intakeLip.position.set(0, -0.42, -4.92);
    const intakeThroat = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.52, 2.85), intakeDarkMat);
    intakeThroat.position.set(0, -0.14, -3.68);
    const shockSplitter = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.44, 1.95), oxidizedTiMat);
    shockSplitter.position.set(0, -0.14, -3.95);
    intakeGroup.add(shockSplitter);

    // Variable compression ramp articulating downward with Mach
    const rampPivot = new THREE.Group();
    rampPivot.name = side < 0 ? 'darkstar_intake_ramp_left' : 'darkstar_intake_ramp_right';
    rampPivot.position.set(0, 0.12, -4.55);
    const rampMesh = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.10, 1.55), oxidizedTiMat);
    rampMesh.position.set(0, -0.16, -0.62);
    rampMesh.rotation.x = 0.22;
    rampPivot.add(rampMesh);
    intakeRampPivots.push(rampPivot);

    // Wide Flat Rectangular Scramjet/Turbine Exhaust Nozzle
    const rectNozzle = new THREE.Group();
    rectNozzle.name = side < 0 ? 'darkstar_nozzle_left' : 'darkstar_nozzle_right';
    rectNozzle.position.set(0, -0.04, 5.05);

    const nozTop = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.12, 1.45), oxidizedTiMat);
    nozTop.position.set(0, 0.24, 0);
    const nozBot = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.10, 1.15), nozzleMat);
    nozBot.position.set(0, -0.24, -0.15);
    const nozOut = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 1.35), nozzleMat);
    nozOut.position.set(side * 0.78, 0, 0);
    const nozIn = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 1.35), nozzleMat);
    nozIn.position.set(-side * 0.78, 0, 0);
    const nozCavity = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.40, 0.75), intakeDarkMat);
    nozCavity.position.set(0, 0, -0.22);
    // Scramjet / turbine internal flameholder vanes inside rectangular TBCC exhaust
    for (const vx of [-0.42, 0, 0.42]) {
      const fVane = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.36, 0.42), oxidizedTiMat);
      fVane.position.set(vx, 0, -0.18);
      rectNozzle.add(fVane);
    }

    rectNozzle.add(nozTop, nozBot, nozOut, nozIn, nozCavity);
    intakeGroup.add(nacelleBox, dorsalHump, intakeLip, intakeThroat, rampPivot, rectNozzle);
    group.add(intakeGroup);
  }

  // 5. Inward-Canted Twin Stealth Vertical Stabilizers + Ventral Strakes
  const rudderPivots: THREE.Group[] = [];
  const vtailShape = new THREE.Shape();
  vtailShape.moveTo(0, 0);
  vtailShape.lineTo(1.85, 2.52);
  vtailShape.lineTo(3.25, 2.52);
  vtailShape.lineTo(3.82, 0);
  vtailShape.closePath();
  const vtailGeo = new THREE.ExtrudeGeometry(vtailShape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 1,
  });
  vtailGeo.rotateY(-Math.PI / 2);
  normalizeExtrudeWingUvs(vtailGeo, 3.2);

  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(vtailGeo, hullMat);
    fin.name = side < 0 ? 'darkstar_vtail_left' : 'darkstar_vtail_right';
    fin.position.set(side * 2.38, 0.18, 6.08);
    fin.rotation.z = side * 0.30; // Signature inward stealth cant!

    const finLeadingEdge = new THREE.Mesh(new THREE.BoxGeometry(0.10, 2.65, 0.24), oxidizedTiMat);
    finLeadingEdge.position.set(0, 1.24, 0.92);
    finLeadingEdge.rotation.x = -0.64;
    fin.add(finLeadingEdge);

    const rudderPivot = new THREE.Group();
    rudderPivot.position.set(0, 1.18, 3.55);
    const rudderMesh = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.85, 0.56), oxidizedTiMat);
    rudderMesh.position.set(0, 0, 0.28);
    rudderPivot.add(rudderMesh);
    fin.add(rudderPivot);
    rudderPivots.push(rudderPivot);
    group.add(fin);

    const ventralStrake = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 3.15), oxidizedTiMat);
    ventralStrake.position.set(side * 1.65, -0.58, 7.95);
    ventralStrake.rotation.z = side * -0.18;
    group.add(ventralStrake);
  }

  // 6. Hypersonic Aerodynamic Plasma Sheath Glow Mesh (> Mach 4.5)
  const plasmaUniforms = THREE.UniformsUtils.clone(PlasmaSheathShader.uniforms);
  const plasmaMat = applyLuminousExhaustBlending(
    new THREE.ShaderMaterial({
      uniforms: plasmaUniforms,
      vertexShader: PlasmaSheathShader.vertexShader,
      fragmentShader: PlasmaSheathShader.fragmentShader,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  const plasmaSheathGroup = new THREE.Group();
  plasmaSheathGroup.name = 'darkstar_plasma_sheath';
  plasmaSheathGroup.visible = false;

  const nosePlasmaGeo = new THREE.ConeGeometry(0.32, 3.8, 18, 8, true);
  nosePlasmaGeo.rotateX(-Math.PI / 2);
  nosePlasmaGeo.scale(1.22, 0.42, 1.0);
  const nosePlasma = new THREE.Mesh(nosePlasmaGeo, plasmaMat);
  nosePlasma.position.set(0, 0.09, -9.95);
  const noseInnerCoreGeo = new THREE.ConeGeometry(0.20, 2.8, 14, 6, true);
  noseInnerCoreGeo.rotateX(-Math.PI / 2);
  noseInnerCoreGeo.scale(1.18, 0.38, 1.0);
  const noseInnerCore = new THREE.Mesh(noseInnerCoreGeo, plasmaMat);
  noseInnerCore.position.set(0, 0.09, -10.25);
  plasmaSheathGroup.add(nosePlasma, noseInnerCore);

  for (const side of [-1, 1]) {
    const chinePlasma = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.105, 7.6, 12, 4, true),
      plasmaMat
    );
    chinePlasma.rotation.x = Math.PI / 2;
    chinePlasma.position.set(side * 1.08, 0.05, -4.65);
    chinePlasma.rotation.y = side * 0.215;
    plasmaSheathGroup.add(chinePlasma);

    const wingEdgePlasma = new THREE.Mesh(
      new THREE.CylinderGeometry(0.072, 0.105, 8.1, 12, 4, true),
      plasmaMat
    );
    wingEdgePlasma.rotation.x = Math.PI / 2;
    wingEdgePlasma.position.set(side * 4.44, 0.03, 3.18);
    wingEdgePlasma.rotation.y = side * 0.54;
    plasmaSheathGroup.add(wingEdgePlasma);

    const lipPlasma = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, 1.62, 10, 2, true),
      plasmaMat
    );
    lipPlasma.rotation.z = Math.PI / 2;
    lipPlasma.position.set(side * 1.56, -0.50, 0.36);
    plasmaSheathGroup.add(lipPlasma);
  }
  plasmaSheathGroup.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.renderOrder = 5;
      child.frustumCulled = false;
    }
  });
  group.add(plasmaSheathGroup);

  // Nav, Strobe, Beacon Lights + Long Blue Hypersonic Ion Exhaust Plume
  const muzzleFlash = new THREE.PointLight('#38bdf8', 0, 28);
  muzzleFlash.position.set(0, 0, -12.0);
  group.add(muzzleFlash);

  const extLights = createAircraftExternalLightsSystem(group, {
    portNav: { pos: new THREE.Vector3(-6.84, 0.02, 8.05), scale: 0.95 },
    stbdNav: { pos: new THREE.Vector3(6.84, 0.02, 8.05), scale: 0.95 },
    tailWhite: { pos: new THREE.Vector3(0, 0.25, 9.6), scale: 0.75 },
    beacons: [
      { pos: new THREE.Vector3(0, 0.72, 0.2), color: '#38bdf8', scale: 1.05 },
      { pos: new THREE.Vector3(0, -0.32, 2.2), color: '#ff1e2d', scale: 0.95 },
    ],
    strobes: [
      { pos: new THREE.Vector3(0, 0.85, 6.85), color: '#38bdf8', scale: 1.2 },
      { pos: new THREE.Vector3(-6.75, 0.04, 8.75), scale: 1.05 },
      { pos: new THREE.Vector3(6.75, 0.04, 8.75), scale: 1.05 },
    ],
    landingLights: [
      { pos: new THREE.Vector3(0, -0.42, -7.2), length: 14, radius: 2.0, pitchDownRad: 0.12, scale: 1.35 },
    ],
  });

  const exhaust = createRealisticExhaustSystem(
    group,
    [
      { position: new THREE.Vector3(-1.56, -0.04, 11.25), radius: 0.62, length: 7.8 },
      { position: new THREE.Vector3(1.56, -0.04, 11.25), radius: 0.62, length: 7.8 },
    ],
    '#38bdf8',
    '#e0f2fe'
  );

  // Retractable Gear (wheels touch groundContactY = -2.0m)
  const dsGearGeo = getAircraftProfile('darkstar').gearGeometry;
  const gearSystem = createAnimatedLandingGear(-2.0, dsGearGeo.noseZ, dsGearGeo.mainZ, dsGearGeo.trackX, dsGearGeo.hipY);
  group.add(gearSystem.gearGroup);

  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.userData.noShadow || obj.name.startsWith('aircraft_landing_light_cone')) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        return;
      }
      const mat = obj.material as THREE.Material;
      if (!(mat instanceof THREE.ShaderMaterial) && (!mat.transparent || mat === canopyMat)) {
        obj.castShadow = true;
        obj.receiveShadow = !obj.userData.disableSelfShadow && mat !== canopyMat;
      }
    }
  });

  let lastDaylight = 1.0;
  let lastGearDown = true;

  const updateSurfaces = (
    pitch: number,
    roll: number,
    yaw: number,
    flapsLevel: number,
    airbrake: boolean,
    timeSec: number,
    _aoaDeg: number = 2.0,
    _bayOpen: boolean = false,
    _firingCannon: boolean = false,
    mach: number = 0.65,
    _cobraActive: boolean = false,
    dt: number = 1 / 60,
    _reverseThrustActive: boolean = false,
    _isOnGround: boolean = false,
    airDensityRatio?: number
  ) => {
    const safeDt = Math.max(0.001, Math.min(dt, 0.05));
    const surfAlpha = 1 - Math.exp(-safeDt * 17.5);
    const rampAlpha = 1 - Math.exp(-safeDt * 13.5);

    const stabBase = computeStabilatorPitchAngle(pitch);
    const flapBase = flapsLevel * 0.10;
    for (const ep of elevonPivots) {
      const target = stabBase + flapBase - ep.side * roll * 0.34;
      ep.pivot.rotation.x = THREE.MathUtils.lerp(ep.pivot.rotation.x, target, surfAlpha);
    }

    rudderPivots.forEach((rp, idx) => {
      const side = idx === 0 ? -1 : 1;
      const target = airbrake ? side * 0.34 : -yaw * 0.38;
      rp.rotation.y = THREE.MathUtils.lerp(rp.rotation.y, target, surfAlpha);
    });

    // TBCC variable intake ramps compress progressively above Mach 1.5 -> 6.0
    const rampAngle = 0.08 + Math.max(0, Math.min(1, (mach - 1.2) / 4.2)) * 0.26;
    for (const rp of intakeRampPivots) {
      rp.rotation.x = THREE.MathUtils.lerp(rp.rotation.x, rampAngle, rampAlpha);
    }

    // Hypersonic Plasma Sheath aerodynamic heating (> Mach 4.5, density-attenuated in near-vacuum)
    const heat = computePlasmaHeatIntensity(mach, undefined, airDensityRatio);
    dsTiThermalUniforms.uHeatLevel.value = heat;
    plasmaSheathGroup.visible = heat > 0.01;
    if (plasmaSheathGroup.visible) {
      plasmaMat.uniforms.uTime.value = timeSec;
      plasmaMat.uniforms.uMach.value = mach;
      plasmaMat.uniforms.uHeatIntensity.value = heat;
    }

    extLights.update(lastDaylight, timeSec, lastGearDown);
  };

  return {
    group,
    afterburnerFlames: exhaust.flames,
    heatHazeMeshes: exhaust.heatHazeMeshes,
    muzzleFlash,
    gearGroup: gearSystem.gearGroup,
    updateGear: gearSystem.update,
    updateExhaust: exhaust.update,
    updateSurfaces,
    updateCockpit: (params) => {
      dsCockpit.update(params);
      lastDaylight = params.daylightFactor ?? 1.0;
      lastGearDown = params.gearDown ?? true;
      extLights.update(lastDaylight, params.timeSec ?? 0, lastGearDown);
    },
    setCockpitMode: (inCockpit: boolean) => {
      for (const m of cockpitOccludingMeshes) {
        m.visible = !inCockpit;
      }
      dsCockpit.setInteriorVisible(inCockpit);
    },
  };
}
