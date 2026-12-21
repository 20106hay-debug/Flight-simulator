import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Compass,
  Crosshair,
  ExternalLink,
  Layers,
  MapPin,
  Minus,
  Navigation,
  Plus,
  X,
} from 'lucide-react';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import { sampleProceduralTerrainBiome } from '../models/terrainElevation';
import { computeNavBearingAndDistance } from '../physics/flightModel';
import { FlightState } from '../types/flight';
import { AiFlightPlan, AirportInfo, DynamicBuildingSpec } from '../types/geofs';
import { approxGeoDistanceMeters } from '../utils/continuousSceneryStreamer';
import { latLonToSlippyFloat } from '../utils/satelliteProjection';
import {
  DEFAULT_MAP_SOURCE_PREFS,
  EffectiveMapSourceConfig,
  MapSourcePreferences,
  OpenMapSourceId,
  getMapSourceUrl,
  resolveEffectiveMapConfig,
} from '../data/openSourceMapCatalog';
import { FloatingWindowShell } from './FloatingWindowShell';
import { OpenMapSourceControl } from './OpenMapSourceControl';
import { resolveDefaultMinimapRect } from '../utils/floatingWindowMath';
import {
  MINIMAP_CONTOUR_LEVELS_M,
  MINIMAP_ZOOM_RANGES_M,
  MinimapBaseStyle,
  MinimapOrientation,
  MinimapRunwaySegment,
  aggregateMinimapBuildings,
  computeMinimapScaleBar,
  computeRunwayMinimapGeometry,
  findTappedAirportOnMinimap,
  isContourBoundary,
  panMinimapGeoCenter,
  parseRunwayEnds,
  projectGeoToMinimap,
  projectMinimapFlightPlan,
} from '../utils/minimapMath';

import {
  DestinationGuidanceTelemetry,
  formatDestinationDistance,
} from '../utils/destinationGuidance';
import {
  AirspaceTrafficContact,
  ApproachGuidanceResult,
  getAirspaceQualityBudget,
  projectGeoPoint,
  shortestDeltaLonDeg,
} from '../utils/airspaceApproach';
import { EffectiveQualityLevel } from '../utils/performanceSystems';

interface LiveMinimapPanelProps {
  flight: FlightState;
  navAirport: AirportInfo | null;
  activeFlightPlan: AiFlightPlan | null;
  destinationGuidance?: DestinationGuidanceTelemetry | null;
  airspaceContacts?: AirspaceTrafficContact[];
  approachGuidance?: ApproachGuidanceResult | null;
  effectiveQualityLevel?: EffectiveQualityLevel;
  dynamicBuildings: DynamicBuildingSpec[];
  streamedSectorCount?: number;
  autoEnhanceEnabled?: boolean;
  effectiveMapConfig?: EffectiveMapSourceConfig;
  mapPrefs?: MapSourcePreferences;
  mapFallbackNotice?: string | null;
  onChangeMapPrefs?: (next: MapSourcePreferences) => void;
  onResetMapPrefsToAuto?: () => void;
  onSelectNavAirport: (airport: AirportInfo) => void;
  onOpenFullNavMap: (icao?: string) => void;
  onClearDestination?: () => void;
  onClose: () => void;
}

const TILE_IMG_CACHE = new Map<string, HTMLImageElement>();

function getOrLoadOpenMapTile(
  sourceChain: OpenMapSourceId[],
  z: number,
  x: number,
  y: number,
  onReady: () => void,
  chainIdx: number = 0
): HTMLImageElement | null {
  const sourceId = sourceChain[chainIdx];
  if (!sourceId || sourceId === 'procedural_terrain') return null;

  const n = 1 << z;
  const wx = ((x % n) + n) % n;
  const cy = Math.max(0, Math.min(n - 1, y));
  const key = `${sourceId}:${z}/${wx}/${cy}`;
  const cached = TILE_IMG_CACHE.get(key);
  if (cached) {
    if (cached.dataset.failed === '1') {
      return getOrLoadOpenMapTile(sourceChain, z, x, y, onReady, chainIdx + 1);
    }
    return cached.complete && cached.naturalWidth > 0 ? cached : null;
  }
  const url = getMapSourceUrl(sourceId, z, wx, cy);
  if (!url) {
    return getOrLoadOpenMapTile(sourceChain, z, x, y, onReady, chainIdx + 1);
  }
  if (TILE_IMG_CACHE.size > 140) {
    const oldestKey = TILE_IMG_CACHE.keys().next().value;
    if (oldestKey) TILE_IMG_CACHE.delete(oldestKey);
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = onReady;
  img.onerror = () => {
    img.dataset.failed = '1';
    getOrLoadOpenMapTile(sourceChain, z, x, y, onReady, chainIdx + 1);
  };
  img.src = url;
  TILE_IMG_CACHE.set(key, img);
  return null;
}

function colorForBiome(
  elev: number,
  landFactor: number,
  tacticalOnly: boolean,
  hillShade: number
): [number, number, number] {
  const shade = Math.max(0.76, Math.min(1.22, 1.0 + hillShade * 0.22));
  if (tacticalOnly) {
    if (elev <= 0.4 && landFactor < 0.42) return [7, 25, 42];
    if (elev > 420) {
      return [Math.round(24 * shade), Math.round(62 * shade), Math.round(48 * shade)];
    }
    return [Math.round(14 * shade), Math.round(40 * shade), Math.round(31 * shade)];
  }
  if (elev <= 0.25 && landFactor < 0.34) {
    return [10, 44, 78];
  }
  if (elev <= 1.2 && landFactor < 0.52) {
    return [22, 92, 126];
  }
  if (elev <= 4.5 && landFactor < 0.72) {
    return [132, 126, 94];
  }
  let r = 36;
  let g = 88;
  let b = 56;
  if (elev >= 1100) {
    r = 188;
    g = 200;
    b = 214;
  } else if (elev >= 480) {
    r = 96;
    g = 100;
    b = 86;
  } else if (elev >= 140) {
    r = 58;
    g = 102;
    b = 58;
  }
  return [
    Math.min(255, Math.round(r * shade)),
    Math.min(255, Math.round(g * shade)),
    Math.min(255, Math.round(b * shade)),
  ];
}

export const LiveMinimapPanel: React.FC<LiveMinimapPanelProps> = ({
  flight,
  navAirport,
  activeFlightPlan,
  destinationGuidance = null,
  airspaceContacts = [],
  approachGuidance = null,
  effectiveQualityLevel = 'HIGH',
  dynamicBuildings,
  streamedSectorCount = 0,
  autoEnhanceEnabled = true,
  effectiveMapConfig,
  mapPrefs,
  mapFallbackNotice,
  onChangeMapPrefs,
  onResetMapPrefsToAuto,
  onSelectNavAirport,
  onOpenFullNavMap,
  onClearDestination,
  onClose,
}) => {
  const [orientation, setOrientation] = useState<MinimapOrientation>('heading-up');
  const [baseStyle, setBaseStyle] = useState<MinimapBaseStyle>('terrain');
  const [showSourceDrawer, setShowSourceDrawer] = useState(false);
  const [localPrefs, setLocalPrefs] = useState<MapSourcePreferences>(DEFAULT_MAP_SOURCE_PREFS);
  const [zoomIdx, setZoomIdx] = useState<number>(2); // 25 km default
  const [tileTrigger, setTileTrigger] = useState(0);
  const [panCenter, setPanCenter] = useState<{ lat: number; lon: number } | null>(null);
  const [viewportDims, setViewportDims] = useState<{ width: number; height: number }>({
    width: 276,
    height: 208,
  });

  const activePrefs = mapPrefs ?? localPrefs;
  const activeConfig =
    effectiveMapConfig ?? resolveEffectiveMapConfig(flight.latitude, flight.longitude, activePrefs);

  useEffect(() => {
    if (activePrefs.mode === 'manual') {
      setBaseStyle(activePrefs.manualMapSource === 'procedural_terrain' ? 'terrain' : 'satellite');
    }
  }, [activePrefs.mode, activePrefs.manualMapSource]);

  const handlePrefsChange = (next: MapSourcePreferences) => {
    if (onChangeMapPrefs) onChangeMapPrefs(next);
    else setLocalPrefs(next);
    if (next.mode === 'manual') {
      setBaseStyle(next.manualMapSource === 'procedural_terrain' ? 'terrain' : 'satellite');
    }
  };
  const handleResetAuto = () => {
    if (onResetMapPrefsToAuto) onResetMapPrefsToAuto();
    else setLocalPrefs({ ...DEFAULT_MAP_SOURCE_PREFS });
  };

  const viewportBoxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const terrainRasterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const terrainImageDataRef = useRef<ImageData | null>(null);
  const terrainElevGridRef = useRef<Float32Array | null>(null);
  const terrainLandGridRef = useRef<Float32Array | null>(null);
  const terrainRasterMetaRef = useRef<{
    lat: number;
    lon: number;
    rangeMeters: number;
    style: MinimapBaseStyle;
    builtAtMs: number;
  } | null>(null);
  const lastRenderedRunwaysRef = useRef<MinimapRunwaySegment[]>([]);

  const panGestureRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
    totalMovePx: number;
  } | null>(null);
  const suppressNextTapRef = useRef(false);

  const rangeMeters = MINIMAP_ZOOM_RANGES_M[zoomIdx];
  const mapCenterLat = panCenter ? panCenter.lat : flight.latitude;
  const mapCenterLon = panCenter ? panCenter.lon : flight.longitude;

  // Crisp HiDPI backing resolution tracking container size changes in real time
  useEffect(() => {
    const el = viewportBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateDims = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(160, Math.round(rect.width));
      const h = Math.max(100, Math.round(rect.height));
      setViewportDims((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    updateDims();
    const ro = new ResizeObserver(updateDims);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const navSummary = useMemo(() => {
    if (!navAirport) return null;
    return computeNavBearingAndDistance(
      flight.latitude,
      flight.longitude,
      navAirport.lat,
      navAirport.lon
    );
  }, [flight.latitude, flight.longitude, navAirport]);

  const buildingHotspots = useMemo(
    () =>
      aggregateMinimapBuildings(
        dynamicBuildings,
        mapCenterLat,
        mapCenterLon,
        rangeMeters
      ),
    [dynamicBuildings, mapCenterLat, mapCenterLon, rangeMeters]
  );

  // Sync offscreen 112x112 topographic coastline + contour + hillshade raster
  const ensureTerrainRaster = (
    centerLat: number,
    centerLon: number,
    curRangeM: number,
    style: MinimapBaseStyle
  ): HTMLCanvasElement => {
    let off = terrainRasterCanvasRef.current;
    if (!off) {
      off = document.createElement('canvas');
      off.width = 112;
      off.height = 112;
      terrainRasterCanvasRef.current = off;
    }

    const prev = terrainRasterMetaRef.current;
    const cosLat = Math.max(0.2, Math.cos((centerLat * Math.PI) / 180));
    const qualityBudget = getAirspaceQualityBudget(effectiveQualityLevel);
    const movedM = prev
      ? Math.hypot(
          (centerLat - prev.lat) * 111320,
          shortestDeltaLonDeg(prev.lon, centerLon) * 111320 * cosLat
        )
      : Infinity;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (
      prev &&
      prev.rangeMeters === curRangeM &&
      prev.style === style &&
      (movedM < curRangeM * 0.16 ||
        (movedM < curRangeM * 0.45 && nowMs - prev.builtAtMs < Math.max(260, qualityBudget.updateIntervalMs)))
    ) {
      return off;
    }

    const octx = off.getContext('2d');
    if (octx) {
      const w = off.width;
      const h = off.height;
      let img = terrainImageDataRef.current;
      if (!img || img.width !== w || img.height !== h) {
        img = octx.createImageData(w, h);
        terrainImageDataRef.current = img;
      }
      if (!terrainElevGridRef.current || terrainElevGridRef.current.length !== w * h) {
        terrainElevGridRef.current = new Float32Array(w * h);
        terrainLandGridRef.current = new Float32Array(w * h);
      }
      const elevGrid = terrainElevGridRef.current;
      const landGrid = terrainLandGridRef.current!;
      const data = img.data;

      // Cover 1.55x radius so 45-deg rotated heading-up canvas has zero corner gaps
      const spanM = curRangeM * 1.55;
      const degPerMeterLat = 1 / 111320;
      const degPerMeterLon = 1 / (111320 * cosLat);

      for (let py = 0; py < h; py++) {
        const northM = (0.5 - py / (h - 1)) * 2 * spanM;
        const sLat = centerLat + northM * degPerMeterLat;
        for (let px = 0; px < w; px++) {
          const eastM = (px / (w - 1) - 0.5) * 2 * spanM;
          const sLon = centerLon + eastM * degPerMeterLon;
          const biome = sampleProceduralTerrainBiome(sLat, sLon, GLOBAL_AIRPORTS);
          const cellIdx = py * w + px;
          elevGrid[cellIdx] = biome.elev;
          landGrid[cellIdx] = biome.landFactor;
        }
      }

      const cellSpanM = Math.max(40, (2 * spanM) / (w - 1));
      const isTactical = style === 'tactical';

      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const cellIdx = py * w + px;
          const elev = elevGrid[cellIdx];
          const landFactor = landGrid[cellIdx];
          const rightIdx = py * w + Math.min(w - 1, px + 1);
          const downIdx = Math.min(h - 1, py + 1) * w + px;

          const dzdx = (elevGrid[rightIdx] - elev) / cellSpanM;
          const dzdy = (elev - elevGrid[downIdx]) / cellSpanM;
          const hillShade = Math.max(-0.85, Math.min(0.85, (-dzdx * 0.7 + dzdy * 0.7) * 2.2));

          let [r, g, b] = colorForBiome(elev, landFactor, isTactical, hillShade);

          // Crisp shoreline highlight where sea meets coast
          const rightLand = landGrid[rightIdx];
          const downLand = landGrid[downIdx];
          if (
            (landFactor < 0.45 && (rightLand >= 0.45 || downLand >= 0.45)) ||
            (landFactor >= 0.45 && (rightLand < 0.45 || downLand < 0.45))
          ) {
            r = isTactical ? 45 : 162;
            g = isTactical ? 185 : 218;
            b = isTactical ? 160 : 210;
          } else if (
            elev > 15 &&
            isContourBoundary(elev, elevGrid[rightIdx], elevGrid[downIdx], MINIMAP_CONTOUR_LEVELS_M)
          ) {
            // Crisp topographic contour line
            r = Math.round(r * 0.62 + (isTactical ? 34 : 18));
            g = Math.round(g * 0.62 + (isTactical ? 112 : 30));
            b = Math.round(b * 0.62 + (isTactical ? 76 : 16));
          }

          const idx = cellIdx * 4;
          data[idx] = Math.min(255, Math.max(0, r));
          data[idx + 1] = Math.min(255, Math.max(0, g));
          data[idx + 2] = Math.min(255, Math.max(0, b));
          data[idx + 3] = 255;
        }
      }
      octx.putImageData(img, 0, 0);
    }

    terrainRasterMetaRef.current = {
      lat: centerLat,
      lon: centerLon,
      rangeMeters: curRangeM,
      style,
      builtAtMs: nowMs,
    };
    return off;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cssW = Math.max(160, viewportDims.width);
    const cssH = Math.max(100, viewportDims.height);
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);

    const backingW = Math.round(cssW * dpr);
    const backingH = Math.round(cssH * dpr);
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);

    const cx = cssW * 0.5;
    const cy = cssH * 0.5;
    const halfMinPx = Math.max(16, Math.min(cssW, cssH) * 0.5);
    const pxPerMeter = halfMinPx / rangeMeters;
    const mapRotationRad = orientation === 'heading-up' ? (-flight.headingDeg * Math.PI) / 180 : 0;

    // 1. Base map raster layer (rotated smoothly when in Heading-Up mode)
    ctx.fillStyle = '#06131f';
    ctx.fillRect(0, 0, cssW, cssH);

    const terrainRaster = ensureTerrainRaster(
      mapCenterLat,
      mapCenterLon,
      rangeMeters,
      baseStyle
    );
    const meta = terrainRasterMetaRef.current!;
    const cosLat = Math.max(0.2, Math.cos((mapCenterLat * Math.PI) / 180));
    const rasterOffsetEastPx =
      shortestDeltaLonDeg(mapCenterLon, meta.lon) * 111320 * cosLat * pxPerMeter;
    const rasterOffsetNorthPx = (meta.lat - mapCenterLat) * 111320 * pxPerMeter;
    const rasterDrawSizePx = rangeMeters * 1.55 * 2 * pxPerMeter;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(mapRotationRad);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      terrainRaster,
      rasterOffsetEastPx - rasterDrawSizePx * 0.5,
      -rasterOffsetNorthPx - rasterDrawSizePx * 0.5,
      rasterDrawSizePx,
      rasterDrawSizePx
    );

    // Optional live Open-Source Map Slippy Tiles layered over procedural terrain base
    if (baseStyle === 'satellite' && activeConfig.activeMapSource !== 'procedural_terrain') {
      const zoom =
        rangeMeters <= 6000
          ? 13
          : rangeMeters <= 15000
          ? 12
          : rangeMeters <= 32000
          ? 11
          : rangeMeters <= 65000
          ? 10
          : 9;
      const centerSlippy = latLonToSlippyFloat(mapCenterLat, mapCenterLon, zoom);
      const earthCircumf = 40075016.686;
      const metersPerTile =
        (earthCircumf * Math.max(0.2, Math.cos((mapCenterLat * Math.PI) / 180))) /
        Math.pow(2, zoom);
      const tileDrawPx = metersPerTile * pxPerMeter;
      const baseX = Math.floor(centerSlippy.x);
      const baseY = Math.floor(centerSlippy.y);
      const fracX = centerSlippy.x - baseX;
      const fracY = centerSlippy.y - baseY;

      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const img = getOrLoadOpenMapTile(
            activeConfig.mapFallbackChain,
            zoom,
            baseX + dx,
            baseY + dy,
            () => setTileTrigger((v) => v + 1)
          );
          if (img) {
            const drawX = (dx - fracX) * tileDrawPx;
            const drawY = (dy - fracY) * tileDrawPx;
            ctx.drawImage(img, drawX, drawY, tileDrawPx + 0.6, tileDrawPx + 0.6);
          }
        }
      }
      ctx.fillStyle =
        activeConfig.activeMapSource === 'carto_dark' ||
        activeConfig.activeMapSource === 'esri_dark'
          ? 'rgba(2, 10, 18, 0.04)'
          : 'rgba(2, 10, 18, 0.20)';
      ctx.fillRect(-cssW, -cssH, cssW * 2, cssH * 2);
    }
    ctx.restore();

    // 2. Tactical crosshairs & cardinal N / E / S / W markers (circle overlays removed)
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.14)';
    ctx.beginPath();
    ctx.moveTo(cx - halfMinPx, cy);
    ctx.lineTo(cx + halfMinPx, cy);
    ctx.moveTo(cx, cy - halfMinPx);
    ctx.lineTo(cx, cy + halfMinPx);
    ctx.stroke();

    const ringR = halfMinPx * 0.90;
    const cardinals = [
      { label: 'N', deg: 0, color: '#f87171' },
      { label: 'E', deg: 90, color: '#94a3b8' },
      { label: 'S', deg: 180, color: '#94a3b8' },
      { label: 'W', deg: 270, color: '#94a3b8' },
    ];
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const card of cardinals) {
      const angDeg = orientation === 'heading-up' ? card.deg - flight.headingDeg : card.deg;
      const rad = (angDeg * Math.PI) / 180;
      const tx = cx + Math.sin(rad) * ringR;
      const ty = cy - Math.cos(rad) * ringR;
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.fillRect(tx - 6, ty - 6, 12, 12);
      ctx.fillStyle = card.color;
      ctx.fillText(card.label, tx, ty);
    }
    ctx.restore();

    // Project ownship location (equals center unless user panned map)
    const ownProj = projectGeoToMinimap({
      lat: flight.latitude,
      lon: flight.longitude,
      centerLat: mapCenterLat,
      centerLon: mapCenterLon,
      headingDeg: flight.headingDeg,
      orientation,
      rangeMeters,
      widthPx: cssW,
      heightPx: cssH,
    });

    // 3. Generated 3D Building Clusters & Skyline Landmarks
    for (let i = 0; i < buildingHotspots.length; i++) {
      const b = buildingHotspots[i];
      const p = projectGeoToMinimap({
        lat: b.lat,
        lon: b.lon,
        centerLat: mapCenterLat,
        centerLon: mapCenterLon,
        headingDeg: flight.headingDeg,
        orientation,
        rangeMeters,
        widthPx: cssW,
        heightPx: cssH,
      });
      if (!p.withinBounds) continue;

      if (b.isLandmark) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = '#0c4a6e';
        ctx.lineWidth = 1;
        ctx.fillRect(-3.2, -3.2, 6.4, 6.4);
        ctx.strokeRect(-3.2, -3.2, 6.4, 6.4);
        ctx.restore();
      } else {
        const size = Math.min(6.5, 2.2 + Math.sqrt(b.count) * 0.9);
        ctx.fillStyle = 'rgba(251, 191, 36, 0.72)';
        ctx.fillRect(p.x - size * 0.5, p.y - size * 0.5, size, size);
      }
    }

    // 4. Active AI Flight Plan Route Polyline, Waypoints & Leg km Badges
    const routeProj = projectMinimapFlightPlan({
      plan: activeFlightPlan,
      centerLat: mapCenterLat,
      centerLon: mapCenterLon,
      headingDeg: flight.headingDeg,
      orientation,
      rangeMeters,
      widthPx: cssW,
      heightPx: cssH,
    });
    if (routeProj.points.length > 0 && activeFlightPlan) {
      ctx.save();
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(ownProj.x, ownProj.y);
      for (let i = 0; i < routeProj.points.length; i++) {
        const pt = routeProj.points[i];
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Distance leg badges along active & upcoming legs
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < routeProj.points.length; i++) {
        const pt = routeProj.points[i];
        const prevX = i === 0 ? ownProj.x : routeProj.points[i - 1].x;
        const prevY = i === 0 ? ownProj.y : routeProj.points[i - 1].y;
        const prevLat = i === 0 ? flight.latitude : activeFlightPlan.waypoints[i - 1].lat;
        const prevLon = i === 0 ? flight.longitude : activeFlightPlan.waypoints[i - 1].lon;
        const wpSpec = activeFlightPlan.waypoints[i];
        const segPx = Math.hypot(pt.x - prevX, pt.y - prevY);
        if (segPx >= 42) {
          const midX = (prevX + pt.x) * 0.5;
          const midY = (prevY + pt.y) * 0.5;
          if (midX > 18 && midX < cssW - 18 && midY > 14 && midY < cssH - 14) {
            const legKm = (approxGeoDistanceMeters(prevLat, prevLon, wpSpec.lat, wpSpec.lon) / 1000).toFixed(1);
            const tag = `${legKm}km`;
            const tw = tag.length * 5.4 + 6;
            ctx.fillStyle = 'rgba(8, 47, 73, 0.88)';
            ctx.fillRect(midX - tw * 0.5, midY - 6, tw, 12);
            ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
            ctx.lineWidth = 0.8;
            ctx.strokeRect(midX - tw * 0.5, midY - 6, tw, 12);
            ctx.fillStyle = '#a5f3fc';
            ctx.fillText(tag, midX, midY + 0.5);
          }
        }
      }

      for (let i = 0; i < routeProj.points.length; i++) {
        const pt = routeProj.points[i];
        if (!pt.withinBounds) continue;
        const half = pt.isActive ? 3.5 : 2.5;
        ctx.fillStyle = pt.isActive ? '#34d399' : '#06b6d4';
        ctx.fillRect(pt.x - half, pt.y - half, half * 2, half * 2);
        ctx.strokeStyle = '#022c22';
        ctx.lineWidth = 1;
        ctx.strokeRect(pt.x - half, pt.y - half, half * 2, half * 2);

        if (pt.isActive && pt.name) {
          ctx.font = 'bold 8px monospace';
          ctx.fillStyle = '#6ee7b7';
          ctx.fillText(pt.name.slice(0, 10), pt.x, pt.y - 9);
        }
      }
      ctx.restore();
    }

    // 5. Nav Target Bearing Vector & 10km Extended Runway Approach Centerline (when navAirport set)
    if (navAirport) {
      const navProj = projectGeoToMinimap({
        lat: navAirport.lat,
        lon: navAirport.lon,
        centerLat: mapCenterLat,
        centerLon: mapCenterLon,
        headingDeg: flight.headingDeg,
        orientation,
        rangeMeters,
        widthPx: cssW,
        heightPx: cssH,
      });
      const iafGeo = projectGeoPoint(
        navAirport.lat,
        navAirport.lon,
        (navAirport.runwayHeadingDeg + 180) % 360,
        10000
      );
      const iafProj = projectGeoToMinimap({
        lat: iafGeo.lat,
        lon: iafGeo.lon,
        centerLat: mapCenterLat,
        centerLon: mapCenterLon,
        headingDeg: flight.headingDeg,
        orientation,
        rangeMeters,
        widthPx: cssW,
        heightPx: cssH,
      });
      ctx.save();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(ownProj.x, ownProj.y);
      ctx.lineTo(navProj.x, navProj.y);
      ctx.stroke();

      // Extended final approach centerline (solid/dashed angular line, no circles)
      ctx.strokeStyle = approachGuidance?.aligned
        ? 'rgba(52, 211, 153, 0.9)'
        : 'rgba(251, 191, 36, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 3]);
      ctx.beginPath();
      ctx.moveTo(navProj.x, navProj.y);
      ctx.lineTo(iafProj.x, iafProj.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 5b. Active Manual Destination Guidance Marker & Course Vector
    if (destinationGuidance) {
      const destProj = projectGeoToMinimap({
        lat: destinationGuidance.target.lat,
        lon: destinationGuidance.target.lon,
        centerLat: mapCenterLat,
        centerLon: mapCenterLon,
        headingDeg: flight.headingDeg,
        orientation,
        rangeMeters,
        widthPx: cssW,
        heightPx: cssH,
      });
      const pinColor = destinationGuidance.arrived
        ? '#34d399'
        : destinationGuidance.approaching
        ? '#fbbf24'
        : '#22d3ee';

      ctx.save();
      ctx.strokeStyle = pinColor;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(ownProj.x, ownProj.y);
      ctx.lineTo(destProj.x, destProj.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Approaching / arrived diamond indicator around destination
      if (destinationGuidance.approaching || destinationGuidance.arrived) {
        ctx.strokeStyle = pinColor;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(destProj.x, destProj.y - 10.5);
        ctx.lineTo(destProj.x + 10.5, destProj.y);
        ctx.lineTo(destProj.x, destProj.y + 10.5);
        ctx.lineTo(destProj.x - 10.5, destProj.y);
        ctx.closePath();
        ctx.stroke();
      }

      // Destination Diamond Marker
      ctx.fillStyle = pinColor;
      ctx.strokeStyle = '#020617';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(destProj.x, destProj.y - 6.5);
      ctx.lineTo(destProj.x + 6.5, destProj.y);
      ctx.lineTo(destProj.x, destProj.y + 6.5);
      ctx.lineTo(destProj.x - 6.5, destProj.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Label pill on minimap
      const destLabel = `${destinationGuidance.target.icao || destinationGuidance.target.name.slice(0, 8)} ${formatDestinationDistance(destinationGuidance.distanceMeters)}`;
      ctx.font = 'bold 8.5px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const labelW = Math.min(110, Math.max(46, destLabel.length * 5.6 + 8));
      ctx.fillStyle = 'rgba(2, 6, 23, 0.88)';
      ctx.fillRect(destProj.x - labelW * 0.5, destProj.y - 21, labelW, 12);
      ctx.fillStyle = pinColor;
      ctx.fillText(destLabel, destProj.x, destProj.y - 10);
      ctx.restore();
    }

    // 6. Nearby Airports, Paved Runways, Threshold Piano Keys & Runway Designator Numbers
    const renderedRunways: MinimapRunwaySegment[] = [];
    for (let i = 0; i < GLOBAL_AIRPORTS.length; i++) {
      const apt = GLOBAL_AIRPORTS[i];
      const seg = computeRunwayMinimapGeometry({
        airport: apt,
        centerLat: mapCenterLat,
        centerLon: mapCenterLon,
        headingDeg: flight.headingDeg,
        orientation,
        rangeMeters,
        widthPx: cssW,
        heightPx: cssH,
      });
      if (!seg) continue;
      renderedRunways.push(seg);
      const isSelected = navAirport?.icao === apt.icao;
      const segLenPx = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
      const ux = segLenPx > 0.001 ? (seg.x2 - seg.x1) / segLenPx : 0;
      const uy = segLenPx > 0.001 ? (seg.y2 - seg.y1) / segLenPx : -1;
      const pxN = -uy;
      const pyN = ux;

      ctx.save();
      // Asphalt runway casing
      ctx.strokeStyle = '#090d16';
      ctx.lineWidth = isSelected ? 7.5 : 5.8;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.stroke();

      // Runway deck highlight
      ctx.strokeStyle = isSelected ? '#fbbf24' : '#334155';
      ctx.lineWidth = isSelected ? 4.4 : 3.4;
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.stroke();

      // Crisp center line dashes + threshold piano keys when zoomed in
      if (segLenPx >= 14) {
        ctx.strokeStyle = isSelected ? '#fef3c7' : '#e2e8f0';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([2.5, 2.5]);
        ctx.beginPath();
        ctx.moveTo(seg.x1 + ux * 3, seg.y1 + uy * 3);
        ctx.lineTo(seg.x2 - ux * 3, seg.y2 - uy * 3);
        ctx.stroke();
        ctx.setLineDash([]);

        // Threshold piano key bars
        for (const endPt of [
          { x: seg.x1 + ux * 1.5, y: seg.y1 + uy * 1.5 },
          { x: seg.x2 - ux * 1.5, y: seg.y2 - uy * 1.5 },
        ]) {
          ctx.strokeStyle = '#f8fafc';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(endPt.x - pxN * 1.8, endPt.y - pyN * 1.8);
          ctx.lineTo(endPt.x + pxN * 1.8, endPt.y + pyN * 1.8);
          ctx.stroke();
        }
      }

      // Runway threshold numbers (e.g. 05L / 23R) when zoomed within terminal chart range
      if (segLenPx >= 24 && rangeMeters <= 25000) {
        const ends = parseRunwayEnds(seg.runwayDesignator);
        ctx.font = 'bold 7.5px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isSelected ? '#fde68a' : '#cbd5e1';
        if (ends.rwy1) {
          ctx.fillText(ends.rwy1, seg.x1 - ux * 7, seg.y1 - uy * 7);
        }
        if (ends.rwy2) {
          ctx.fillText(ends.rwy2, seg.x2 + ux * 7, seg.y2 + uy * 7);
        }
      }

      // ICAO Tag
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const tagW = 32;
      ctx.fillStyle = isSelected ? 'rgba(245, 158, 11, 0.92)' : 'rgba(6, 78, 59, 0.88)';
      ctx.fillRect(seg.cx - tagW * 0.5, seg.cy - 18, tagW, 12);
      ctx.fillStyle = isSelected ? '#000000' : '#a7f3d0';
      ctx.fillText(seg.icao, seg.cx, seg.cy - 7);
      ctx.restore();
    }
    lastRenderedRunwaysRef.current = renderedRunways;

    // 6b. Clean Airspace Traffic Tracks & Altitude-Delta Markers (directional chevrons only; zero circles, zero UAVs)
    const trafficBudget = getAirspaceQualityBudget(effectiveQualityLevel);
    const visibleTrafficCount = Math.min(airspaceContacts.length, trafficBudget.maxContacts);
    for (let i = 0; i < visibleTrafficCount; i++) {
      const tc = airspaceContacts[i];
      const p = projectGeoToMinimap({
        lat: tc.lat,
        lon: tc.lon,
        centerLat: mapCenterLat,
        centerLon: mapCenterLon,
        headingDeg: flight.headingDeg,
        orientation,
        rangeMeters,
        widthPx: cssW,
        heightPx: cssH,
      });
      if (!p.withinBounds) continue;

      const markerColor =
        tc.proximity === 'alert'
          ? '#f87171'
          : tc.proximity === 'advisory'
          ? '#fbbf24'
          : '#38bdf8';

      ctx.save();
      if (trafficBudget.showTrail && tc.trail.length > 0) {
        ctx.strokeStyle =
          tc.proximity === 'alert'
            ? 'rgba(248, 113, 113, 0.55)'
            : 'rgba(56, 189, 248, 0.35)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        for (let k = 0; k < tc.trail.length; k++) {
          const tp = projectGeoToMinimap({
            lat: tc.trail[k].lat,
            lon: tc.trail[k].lon,
            centerLat: mapCenterLat,
            centerLon: mapCenterLon,
            headingDeg: flight.headingDeg,
            orientation,
            rangeMeters,
            widthPx: cssW,
            heightPx: cssH,
          });
          ctx.lineTo(tp.x, tp.y);
        }
        ctx.stroke();
      }

      const tcRotRad =
        orientation === 'heading-up'
          ? ((tc.headingDeg - flight.headingDeg) * Math.PI) / 180
          : (tc.headingDeg * Math.PI) / 180;
      ctx.translate(p.x, p.y);
      ctx.rotate(tcRotRad);
      ctx.fillStyle = markerColor;
      ctx.strokeStyle = '#020617';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(0, -5.5);
      ctx.lineTo(4.2, 4.2);
      ctx.lineTo(0, 2.0);
      ctx.lineTo(-4.2, 4.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      if (trafficBudget.showLabels) {
        ctx.save();
        ctx.font = 'bold 7.5px monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const tag = `${tc.callsign} ${tc.altDeltaLabel}`;
        ctx.fillStyle = 'rgba(2, 6, 23, 0.80)';
        ctx.fillRect(p.x + 6, p.y - 5.5, tag.length * 4.8 + 4, 10.5);
        ctx.fillStyle = markerColor;
        ctx.fillText(tag, p.x + 8, p.y);
        ctx.restore();
      }
    }

    // 7. Ownship Aircraft Marker & Forward Track Leader (UAV & circle overlays removed)
    const craftRotRad =
      orientation === 'heading-up' ? 0 : (flight.headingDeg * Math.PI) / 180;
    ctx.save();
    ctx.translate(ownProj.x, ownProj.y);
    ctx.rotate(craftRotRad);

    // Nose course leader line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(0, -Math.min(halfMinPx * 0.65, 42));
    ctx.stroke();

    // Swept aircraft silhouette
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#064e3b';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(2.4, -2.5);
    ctx.lineTo(8.5, 2.5);
    ctx.lineTo(8.5, 4.5);
    ctx.lineTo(2.4, 2.6);
    ctx.lineTo(2.0, 6.8);
    ctx.lineTo(4.6, 9.2);
    ctx.lineTo(0, 7.8);
    ctx.lineTo(-4.6, 9.2);
    ctx.lineTo(-2.0, 6.8);
    ctx.lineTo(-2.4, 2.6);
    ctx.lineTo(-8.5, 4.5);
    ctx.lineTo(-8.5, 2.5);
    ctx.lineTo(-2.4, -2.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }, [
    flight.latitude,
    flight.longitude,
    flight.headingDeg,
    mapCenterLat,
    mapCenterLon,
    viewportDims.width,
    viewportDims.height,
    orientation,
    baseStyle,
    rangeMeters,
    navAirport,
    activeFlightPlan,
    destinationGuidance,
    airspaceContacts,
    approachGuidance,
    effectiveQualityLevel,
    buildingHotspots,
    tileTrigger,
    activeConfig.activeMapSource,
  ]);

  const scaleBar = useMemo(
    () => computeMinimapScaleBar(rangeMeters, Math.min(viewportDims.width, viewportDims.height) * 0.5),
    [rangeMeters, viewportDims.width, viewportDims.height]
  );

  // Isolated canvas map panning (separate from FloatingWindowShell header dragging)
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    panGestureRef.current = {
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
      totalMovePx: 0,
    };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sess = panGestureRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - sess.lastX;
    const dy = e.clientY - sess.lastY;
    sess.lastX = e.clientX;
    sess.lastY = e.clientY;
    sess.totalMovePx += Math.hypot(dx, dy);

    if (sess.totalMovePx > 4) {
      setPanCenter((prev) => {
        const curLat = prev ? prev.lat : flight.latitude;
        const curLon = prev ? prev.lon : flight.longitude;
        return panMinimapGeoCenter({
          centerLat: curLat,
          centerLon: curLon,
          dxPx: dx,
          dyPx: dy,
          headingDeg: flight.headingDeg,
          orientation,
          rangeMeters,
          widthPx: viewportDims.width,
          heightPx: viewportDims.height,
        });
      });
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sess = panGestureRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    if (sess.totalMovePx > 6) {
      suppressNextTapRef.current = true;
    }
    panGestureRef.current = null;
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (suppressNextTapRef.current) {
      suppressNextTapRef.current = false;
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const tapX = e.clientX - rect.left;
    const tapY = e.clientY - rect.top;
    const matched = findTappedAirportOnMinimap(
      tapX,
      tapY,
      lastRenderedRunwaysRef.current,
      GLOBAL_AIRPORTS,
      26
    );
    if (matched) {
      onSelectNavAirport(matched);
    }
  };

  const handleCanvasWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (e.deltaY < 0) {
      setZoomIdx((z) => Math.max(0, z - 1));
    } else if (e.deltaY > 0) {
      setZoomIdx((z) => Math.min(MINIMAP_ZOOM_RANGES_M.length - 1, z + 1));
    }
  };

  const styleLabels: Record<MinimapBaseStyle, string> = {
    terrain: '海陸',
    satellite: '衛星',
    tactical: '戰術',
  };

  const cycleBaseStyle = () => {
    const order: MinimapBaseStyle[] = ['terrain', 'satellite', 'tactical'];
    setBaseStyle(order[(order.indexOf(baseStyle) + 1) % order.length]);
  };

  return (
    <FloatingWindowShell
      storageKey="fs_float_minimap_v1"
      testId="live-minimap-panel"
      ariaLabel="即時戰術航圖浮動視窗"
      zIndexClass="z-30"
      defaultRect={resolveDefaultMinimapRect}
      compactSize={{ width: 218, height: 204 }}
      standardSize={{ width: 308, height: 306 }}
      minWidth={210}
      minHeight={196}
      maxWidth={560}
      maxHeight={560}
      className="bg-zinc-950/92 border-2 border-emerald-500/60 rounded-xl shadow-[0_8px_28px_rgba(0,0,0,0.65)] font-mono text-zinc-100"
      headerClassName="px-2 pb-1.5 bg-zinc-900/95 border-b border-emerald-500/35"
      bodyClassName="flex-1 min-h-0 flex flex-col"
      headerContent={
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <Compass className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="text-[10px] font-black text-emerald-300 tracking-wider truncate">
              即時戰術航圖
            </span>
            {autoEnhanceEnabled && (
              <span className="hidden lg:inline-block px-1 py-0.2 rounded bg-sky-500/20 border border-sky-400/50 text-[8px] font-bold text-sky-300 shrink-0">
                3D AUTO
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="minimap-source-drawer-btn"
              onClick={() => setShowSourceDrawer((v) => !v)}
              title="切換開源地圖與 3D 建築分區來源"
              className={`px-1.5 py-0.5 rounded border text-[9px] font-bold transition-colors ${
                showSourceDrawer
                  ? 'bg-emerald-500 text-black border-emerald-300'
                  : 'bg-zinc-800 hover:bg-zinc-700 border-amber-400/45 text-amber-300'
              }`}
            >
              圖源
            </button>
            <button
              type="button"
              data-testid="minimap-orientation-btn"
              onClick={() =>
                setOrientation((o) => (o === 'heading-up' ? 'north-up' : 'heading-up'))
              }
              title="切換機頭朝上 (Heading-Up) / 正北朝上 (North-Up)"
              className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-emerald-500/40 text-[9px] font-bold text-emerald-300"
            >
              {orientation === 'heading-up' ? '機頭朝上' : '正北朝上'}
            </button>
            <button
              type="button"
              data-testid="minimap-style-btn"
              onClick={cycleBaseStyle}
              title="切換底圖樣式（海陸地形 / 開源圖磚 / 戰術雷達）"
              className="px-1.5 py-0.5 rounded bg-sky-950/80 hover:bg-sky-900 border border-sky-400/45 text-[9px] font-bold text-sky-300 flex items-center gap-0.5"
            >
              <Layers className="w-2.5 h-2.5" />
              <span>{baseStyle === 'satellite' ? activeConfig.activeMapMeta.shortLabel : styleLabels[baseStyle]}</span>
            </button>
            <button
              type="button"
              data-testid="minimap-close-btn"
              onClick={onClose}
              aria-label="關閉小地圖"
              className="p-1 rounded text-zinc-400 hover:text-white hover:bg-zinc-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      }
    >
      {/* Interactive Resizable Map Canvas */}
      <div ref={viewportBoxRef} className="relative flex-1 min-h-0 w-full bg-slate-950">
        {showSourceDrawer && (
          <div
            data-testid="minimap-source-drawer-overlay"
            className="absolute inset-0 z-20 bg-zinc-950/95 p-2 overflow-y-auto flex flex-col justify-between gap-2"
          >
            <OpenMapSourceControl
              compact
              effectiveConfig={activeConfig}
              prefs={activePrefs}
              fallbackNotice={mapFallbackNotice}
              onChangePrefs={handlePrefsChange}
              onResetToAuto={handleResetAuto}
            />
            <button
              type="button"
              onClick={() => setShowSourceDrawer(false)}
              className="w-full py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-[10px] font-bold text-emerald-200"
            >
              完成並返回航圖視窗
            </button>
          </div>
        )}
        <canvas
          ref={canvasRef}
          data-testid="minimap-canvas"
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          onClick={handleCanvasClick}
          onWheel={handleCanvasWheel}
          className="w-full h-full block touch-none cursor-grab active:cursor-grabbing"
        />

        {/* Top-left live heading & zoom range */}
        <div className="absolute top-1.5 left-1.5 pointer-events-none flex flex-col gap-0.5">
          <div className="px-1.5 py-0.5 rounded bg-black/75 border border-emerald-500/35 text-[9px] font-bold text-emerald-300 tabular-nums">
            HDG {String(Math.round(flight.headingDeg) % 360).padStart(3, '0')}° · {(rangeMeters / 1000).toFixed(0)}km
          </div>
          <div className="px-1.5 py-0.5 rounded bg-black/70 border border-amber-500/30 text-[8px] font-semibold text-amber-300 flex items-center gap-1">
            <Building2 className="w-2.5 h-2.5" />
            <span>
              {activeConfig.region.shortName} · 建築 {buildingHotspots.length}
              {streamedSectorCount > 0 ? ` · ${streamedSectorCount}區` : ''}
            </span>
          </div>
        </div>

        {/* Top-right Zoom & 1-Click Re-Center Controls */}
        <div className="absolute top-1.5 right-1.5 flex flex-col gap-1">
          <button
            type="button"
            data-testid="minimap-zoom-in"
            disabled={zoomIdx === 0}
            onClick={() => setZoomIdx((z) => Math.max(0, z - 1))}
            aria-label="放大地圖"
            className="w-7 h-7 rounded bg-black/80 hover:bg-zinc-800 disabled:opacity-40 border border-emerald-500/45 flex items-center justify-center text-emerald-300"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="minimap-zoom-out"
            disabled={zoomIdx === MINIMAP_ZOOM_RANGES_M.length - 1}
            onClick={() =>
              setZoomIdx((z) => Math.min(MINIMAP_ZOOM_RANGES_M.length - 1, z + 1))
            }
            aria-label="縮小地圖"
            className="w-7 h-7 rounded bg-black/80 hover:bg-zinc-800 disabled:opacity-40 border border-emerald-500/45 flex items-center justify-center text-emerald-300"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          {panCenter && (
            <button
              type="button"
              data-testid="minimap-recenter-btn"
              onClick={() => setPanCenter(null)}
              title="一鍵置中追蹤飛機"
              className="px-1.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-black font-black text-[9px] flex items-center justify-center gap-0.5 shadow"
            >
              <Crosshair className="w-3 h-3" />
              <span>置中</span>
            </button>
          )}
        </div>

        {/* Bottom-left Scale Bar (inset from corner resize grip) */}
        <div className="absolute bottom-1.5 left-5 pointer-events-none px-1.5 py-0.5 rounded bg-black/75 border border-zinc-700/80 flex items-center gap-1.5">
          <div
            className="h-1.5 border-x border-b border-emerald-300"
            style={{ width: `${scaleBar.barWidthPx}px` }}
          />
          <span className="text-[8px] font-bold text-emerald-200 tabular-nums">
            {scaleBar.label}
          </span>
        </div>

        {/* Bottom-right Live Coordinates (inset from corner resize grip) */}
        <div className="absolute bottom-1.5 right-5 pointer-events-none px-1.5 py-0.5 rounded bg-black/75 border border-zinc-700/80 text-[8px] text-zinc-200 tabular-nums">
          {mapCenterLat >= 0 ? `${mapCenterLat.toFixed(3)}°N` : `${Math.abs(mapCenterLat).toFixed(3)}°S`},{' '}
          {mapCenterLon >= 0 ? `${mapCenterLon.toFixed(3)}°E` : `${Math.abs(mapCenterLon).toFixed(3)}°W`}
        </div>

        {/* Approach Alignment Hint Strip (shown when within 45km of selected runway) */}
        {approachGuidance && approachGuidance.distanceMeters <= 45000 && (
          <div
            data-testid="minimap-approach-cue"
            className={`absolute bottom-7 left-1/2 -translate-x-1/2 pointer-events-none px-2 py-0.5 rounded border text-[8px] font-bold whitespace-nowrap shadow ${
              approachGuidance.aligned
                ? 'bg-emerald-950/90 border-emerald-400/70 text-emerald-200'
                : 'bg-slate-950/88 border-sky-400/55 text-sky-200'
            }`}
          >
            {approachGuidance.airportIcao} · {approachGuidance.cueText}
          </div>
        )}
      </div>

      {/* Footer: Destination Guidance / Nav Target & GeoFSNavMapModal Sync */}
      <div className="px-3 py-1.5 bg-zinc-900/95 border-t border-emerald-500/30 flex items-center justify-between gap-2 text-[9px] shrink-0">
        <div className="flex items-center gap-1 min-w-0 text-amber-300">
          {destinationGuidance ? (
            <>
              <MapPin
                className={`w-3 h-3 shrink-0 ${
                  destinationGuidance.arrived
                    ? 'text-emerald-400'
                    : destinationGuidance.approaching
                    ? 'text-amber-300'
                    : 'text-cyan-300'
                }`}
              />
              <span
                data-testid="minimap-dest-footer-status"
                className={`truncate font-bold ${
                  destinationGuidance.arrived
                    ? 'text-emerald-300'
                    : destinationGuidance.approaching
                    ? 'text-amber-300'
                    : 'text-cyan-200'
                }`}
              >
                {destinationGuidance.target.icao || destinationGuidance.target.name} ·{' '}
                {String(destinationGuidance.bearingDeg).padStart(3, '0')}° ·{' '}
                {formatDestinationDistance(destinationGuidance.distanceMeters)}
                {destinationGuidance.arrived || destinationGuidance.approaching
                  ? ` (${destinationGuidance.statusLabel})`
                  : ''}
              </span>
              {onClearDestination && (
                <button
                  type="button"
                  data-testid="minimap-clear-dest-btn"
                  onClick={onClearDestination}
                  title="清除目的地"
                  className="ml-0.5 px-1 py-0.2 rounded bg-red-950/90 hover:bg-red-900 border border-red-500/50 text-red-200 text-[8px] font-bold shrink-0"
                >
                  清除
                </button>
              )}
            </>
          ) : navAirport && navSummary ? (
            <>
              <Navigation className="w-3 h-3 shrink-0" />
              <span className="truncate font-bold">
                {navAirport.icao} · {String(navSummary.bearingDeg).padStart(3, '0')}° ·{' '}
                {(navSummary.distanceMeters / 1000).toFixed(1)}km
              </span>
            </>
          ) : (
            <>
              <MapPin className="w-3 h-3 shrink-0 text-zinc-400" />
              <span className="text-zinc-400 truncate">拖曳平移 · 點選跑道設導航</span>
            </>
          )}
        </div>

        <button
          type="button"
          data-testid="minimap-open-navmap-btn"
          onClick={() => onOpenFullNavMap(navAirport?.icao)}
          className="px-2 py-0.5 rounded bg-teal-950 hover:bg-teal-900 border border-teal-400/60 text-teal-200 font-bold flex items-center gap-1 shrink-0"
        >
          <span>全球航圖</span>
          <ExternalLink className="w-2.5 h-2.5" />
        </button>
      </div>
    </FloatingWindowShell>
  );
};
