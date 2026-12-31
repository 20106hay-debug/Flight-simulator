import * as THREE from 'three';

const COLLIMATED_HUD_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>

  varying vec2 vUv;
  varying vec3 vLocalViewDir;

  void main() {
    vUv = uv;
    // Compute view vector from camera into glass local space for true optical collimation at infinity
    vec4 camWorld = vec4(cameraPosition, 1.0);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 worldToFrag = normalize(worldPos.xyz - camWorld.xyz);
    // Transform direction into local plane space (transpose of orthonormal upper-left modelMatrix)
    vec3 rx = normalize(modelMatrix[0].xyz);
    vec3 ry = normalize(modelMatrix[1].xyz);
    vec3 rz = normalize(modelMatrix[2].xyz);
    vLocalViewDir = vec3(dot(worldToFrag, rx), dot(worldToFrag, ry), dot(worldToFrag, rz));

    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const COLLIMATED_HUD_FRAG = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>

  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uParallaxScale;

  varying vec2 vUv;
  varying vec3 vLocalViewDir;

  void main() {
    #include <logdepthbuf_fragment>

    // Project view direction onto the combiner optical plane so the reticle tracks infinity
    float denom = max(0.35, abs(vLocalViewDir.z));
    vec2 angOffset = (vLocalViewDir.xy / denom) * uParallaxScale;
    vec2 p = (vUv - 0.5) * 2.0 - angOffset;

    float r = length(p);
    // Soft clip so symbology stays strictly within the glass aperture
    float mask = smoothstep(0.98, 0.88, max(abs(vUv.x - 0.5) * 2.0, abs(vUv.y - 0.5) * 2.0));

    // Collimated Gun Cross / Boresight Watermark + Velocity Pipper Ring + Pitch Ladder ticks
    float ring = smoothstep(0.018, 0.006, abs(r - 0.22));
    float dotC = smoothstep(0.022, 0.006, r);
    float hWings = smoothstep(0.014, 0.004, abs(p.y)) * step(0.22, abs(p.x)) * step(abs(p.x), 0.44);
    float vFin = smoothstep(0.014, 0.004, abs(p.x)) * step(0.22, p.y) * step(p.y, 0.36);

    // Subtle pitch ladder bars at +/-0.45 and +/-0.72
    float ladder = 0.0;
    for (int i = 1; i <= 2; i++) {
      float py = float(i) * 0.34;
      float barY = min(abs(p.y - py), abs(p.y + py));
      float bar = smoothstep(0.012, 0.003, barY) * step(0.18, abs(p.x)) * step(abs(p.x), 0.48);
      ladder = max(ladder, bar);
    }

    // Subtle outer optical vignette reflection along curved glass edges
    float edgeGlow = pow(max(abs(vUv.x - 0.5) * 2.0, abs(vUv.y - 0.5) * 2.0), 4.0) * 0.16;

    float sym = clamp(ring + dotC * 0.85 + hWings + vFin + ladder * 0.72 + edgeGlow, 0.0, 1.0);
    float alpha = sym * uOpacity * mask;
    if (alpha < 0.005) discard;

    gl_FragColor = vec4(uColor * (1.0 + 0.55 * sym), alpha);
  }
`;

/**
 * Optical collimated parallax HUD reticle ShaderMaterial.
 * Projects symbology along the camera-to-glass ray so the boresight and pipper remain locked
 * at infinity as the pilot's head or camera rotates.
 */
export function createCollimatedHudMaterial(hudHex = '#00FF41'): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(hudHex) },
      uOpacity: { value: 0.48 },
      uParallaxScale: { value: 1.85 },
    },
    vertexShader: COLLIMATED_HUD_VERT,
    fragmentShader: COLLIMATED_HUD_FRAG,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });
}
