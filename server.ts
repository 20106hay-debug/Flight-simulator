import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { GLOBAL_AIRPORTS } from './src/data/globalAirports.ts';
import { getCuratedOpen3dHkBuildings, isNearHongKongRegion } from './src/data/open3dHkBuildings.ts';
import { resolveRegionRule } from './src/data/openSourceMapCatalog.ts';
import {
  generateSectorBuildings,
  isClearedOfAirportCorridors,
  quantizeScenerySector,
} from './src/utils/continuousSceneryStreamer.ts';
import { planOfflineAiRoute } from './src/utils/offlineFlightPlanner.ts';
import type { AiFlightPlan, AiMapOptimization, DynamicBuildingSpec, FlightPhase } from './src/types/geofs.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

function createGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('尚未設定 GEMINI_API_KEY，請於 Settings > Secrets 面板確認金鑰設定。');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'AI 服務暫時無法連線');
  try {
    const parsed = JSON.parse(raw) as { error?: { code?: number; message?: string; status?: string } };
    if (parsed?.error?.message) {
      const code = parsed.error.code;
      if (code === 503 || parsed.error.status === 'UNAVAILABLE') {
        return 'Gemini 模型目前流量較高（503 暫時忙碌），請稍後再試一次。';
      }
      if (code === 429) {
        return 'Gemini API 請求頻率已達上限（429），請稍候再試。';
      }
      return `Gemini API 錯誤 (${code ?? 'ERR'}): ${parsed.error.message}`;
    }
  } catch {
    // Non-JSON message
  }
  return raw;
}

async function generateWithTimeoutAndRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  timeoutMs = 10000
) {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('Gemini AI 回應逾時，請稍後再試。')), timeoutMs)
      );
      return await Promise.race([ai.models.generateContent(params), timeoutPromise]);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('逾時');
      if (attempt === 0 && isTransient) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizePhase(raw: unknown): FlightPhase {
  const upper = String(raw || '').toUpperCase();
  const allowed: FlightPhase[] = ['TAKEOFF', 'CLIMB', 'CRUISE', 'DESCENT', 'APPROACH', 'LANDING'];
  return allowed.includes(upper as FlightPhase) ? (upper as FlightPhase) : 'CRUISE';
}

function sanitizeBuildings(rawList: unknown, centerLat: number, centerLon: number, source: DynamicBuildingSpec['source']): DynamicBuildingSpec[] {
  if (!Array.isArray(rawList)) return [];
  const results: DynamicBuildingSpec[] = [];
  for (let i = 0; i < Math.min(rawList.length, 48); i++) {
    const item = rawList[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object') continue;
    const lat = clampNum(item.lat, centerLat - 0.16, centerLat + 0.16, centerLat);
    const lon = clampNum(item.lon, centerLon - 0.16, centerLon + 0.16, centerLon);
    // Avoid overlapping runways
    const nearRunway = GLOBAL_AIRPORTS.some((apt) => {
      const dLat = Math.abs(lat - apt.lat) * 111320;
      const dLon = Math.abs(lon - apt.lon) * 111320 * Math.max(0.2, Math.cos(apt.lat * (Math.PI / 180)));
      return dLat < 1600 && dLon < 2400;
    });
    if (nearRunway) continue;

    const styleRaw = String(item.style || 'tower');
    const style =
      styleRaw === 'supertall' || styleRaw === 'podium' || styleRaw === 'landmark' || styleRaw === 'bridge_pylon'
        ? styleRaw
        : 'tower';
    const rawColor = typeof item.colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(item.colorHex)
      ? item.colorHex
      : '#cbd8e6';

    results.push({
      id: `ai-bldg-${Date.now()}-${i}`,
      name: String(item.name || `AI Landmark ${i + 1}`).slice(0, 64),
      lat,
      lon,
      widthM: clampNum(item.widthM, 18, 160, 42),
      depthM: clampNum(item.depthM, 18, 160, 42),
      heightM: clampNum(item.heightM, 24, 520, 120),
      yawDeg: clampNum(item.yawDeg, -180, 180, 0),
      style,
      colorHex: rawColor,
      source,
    });
  }
  return results;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // 1. Gemini AI Autonomous Route & Destination 3D Building Planner
  app.post('/api/ai/flight-plan', async (req: Request, res: Response) => {
    try {
      const {
        originQuery = '目前位置',
        originCoords,
        destQuery = '',
        aircraftId = 'f16',
        aircraftName = 'F-16C',
        aircraftCategory = 'fighter',
        maxCruiseAltMeters = 10000,
        cruiseSpeedKnots = 450,
      } = req.body || {};

      if (!String(destQuery || '').trim()) {
        res.status(400).json({ error: '請輸入目的地機場、城市或座標（例如 VHHH、維多利亞港、RJTT）。' });
        return;
      }

      const curLat = clampNum(originCoords?.lat, -85, 85, 25.08);
      const curLon = clampNum(originCoords?.lon, -180, 180, 121.23);
      const curAlt = clampNum(originCoords?.altitudeMeters, 0, 45000, 3800);
      const useCurrent =
        !originQuery ||
        String(originQuery).includes('目前') ||
        String(originQuery).includes('現在') ||
        String(originQuery).toLowerCase().includes('current');

      try {
        const ai = createGeminiClient();
        const airportDirectory = GLOBAL_AIRPORTS.map(
          (a) => `${a.icao} (${a.name}, ${a.city}, lat=${a.lat}, lon=${a.lon}, rwyHdg=${a.runwayHeadingDeg}, elev=${a.elevationMeters}m)`
        ).join('\n');

      const prompt = [
        `You are an expert aviation flight dispatcher and 3D scenery architect.`,
        `Aircraft: ${aircraftName} (category=${aircraftCategory}), nominal cruise altitude ceiling: ${Math.round(Number(maxCruiseAltMeters) || 8000)}m, nominal cruise speed: ${cruiseSpeedKnots} kts.`,
        `Current aircraft coordinates: lat=${curLat.toFixed(4)}, lon=${curLon.toFixed(4)}, altitude=${Math.round(curAlt)}m.`,
        `Requested Origin: "${originQuery}" (useCurrentLocation=${useCurrent}).`,
        `Requested Destination: "${destQuery}".`,
        `Reference airports:\n${airportDirectory}`,
        `Tasks:`,
        `1. Resolve accurate geographic coordinates (lat, lon) for origin (use exact current coordinates if useCurrentLocation=true) and destination (if it matches an airport, include icao, runwayHeadingDeg, elevationMeters; if it is a city/landmark like Hong Kong Victoria Harbour, Taipei 101, Tokyo Tower, resolve its real coordinates and pick an ideal approach heading & low-pass or landing altitude).`,
        `2. Generate 3 to 6 realistic sequential flight waypoints from origin to destination covering CLIMB -> CRUISE -> DESCENT -> APPROACH -> LANDING (or final overflight waypoint if no runway). Keep distances & altitudes physically consistent.`,
        `3. Provide a concise Traditional Chinese ATC clearance briefing (<= 60 characters).`,
        `4. Generate 6 to 12 realistic 3D architectural buildings/landmarks around the destination (never inside airport runways) with accurate local dimensions and subtle realistic building hex colors.`,
      ].join('\n');

      const response = await generateWithTimeoutAndRetry(
        ai,
        {
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                origin: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    icao: { type: Type.STRING },
                    lat: { type: Type.NUMBER },
                    lon: { type: Type.NUMBER },
                    runwayHeadingDeg: { type: Type.NUMBER },
                    elevationMeters: { type: Type.NUMBER },
                  },
                  required: ['name', 'lat', 'lon'],
                },
                destination: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    icao: { type: Type.STRING },
                    lat: { type: Type.NUMBER },
                    lon: { type: Type.NUMBER },
                    runwayHeadingDeg: { type: Type.NUMBER },
                    elevationMeters: { type: Type.NUMBER },
                  },
                  required: ['name', 'lat', 'lon'],
                },
                briefing: { type: Type.STRING },
                waypoints: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      lat: { type: Type.NUMBER },
                      lon: { type: Type.NUMBER },
                      altitudeMeters: { type: Type.NUMBER },
                      speedKnots: { type: Type.NUMBER },
                      phase: { type: Type.STRING },
                    },
                    required: ['name', 'lat', 'lon', 'altitudeMeters', 'speedKnots', 'phase'],
                  },
                },
                aiBuildings: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      lat: { type: Type.NUMBER },
                      lon: { type: Type.NUMBER },
                      widthM: { type: Type.NUMBER },
                      depthM: { type: Type.NUMBER },
                      heightM: { type: Type.NUMBER },
                      yawDeg: { type: Type.NUMBER },
                      style: { type: Type.STRING },
                      colorHex: { type: Type.STRING },
                    },
                    required: ['name', 'lat', 'lon', 'widthM', 'depthM', 'heightM'],
                  },
                },
              },
              required: ['origin', 'destination', 'briefing', 'waypoints', 'aiBuildings'],
            },
          },
        },
        5500
      );

      const parsed = JSON.parse((response.text || '{}').trim());
      const destLat = clampNum(parsed.destination?.lat, -85, 85, curLat);
      const destLon = clampNum(parsed.destination?.lon, -180, 180, curLon);

      const origLat = useCurrent ? curLat : clampNum(parsed.origin?.lat, -85, 85, curLat);
      const origLon = useCurrent ? curLon : clampNum(parsed.origin?.lon, -180, 180, curLon);

      const rawWaypoints = Array.isArray(parsed.waypoints) ? parsed.waypoints : [];
      const waypoints = rawWaypoints.slice(0, 8).map((wp: Record<string, unknown>, idx: number) => ({
        name: String(wp.name || `WPT-${idx + 1}`).slice(0, 40),
        lat: clampNum(wp.lat, -85, 85, destLat),
        lon: clampNum(wp.lon, -180, 180, destLon),
        altitudeMeters: clampNum(wp.altitudeMeters, 60, 30000, 2500),
        speedKnots: clampNum(wp.speedKnots, 110, 3400, Number(cruiseSpeedKnots) || 450),
        phase: normalizePhase(wp.phase),
      }));

      if (waypoints.length === 0) {
        waypoints.push({
          name: String(parsed.destination?.icao || parsed.destination?.name || 'DEST').slice(0, 32),
          lat: destLat,
          lon: destLon,
          altitudeMeters: parsed.destination?.icao ? 350 : 600,
          speedKnots: parsed.destination?.icao ? 180 : 320,
          phase: parsed.destination?.icao ? 'APPROACH' : 'DESCENT',
        });
      }

      const aiBuildings = sanitizeBuildings(parsed.aiBuildings, destLat, destLon, 'ai_generated');

      const plan: AiFlightPlan = {
        id: `plan-${Date.now()}`,
        origin: {
          name: useCurrent ? '目前飛行位置' : String(parsed.origin?.name || originQuery),
          icao: parsed.origin?.icao ? String(parsed.origin.icao).toUpperCase() : undefined,
          lat: origLat,
          lon: origLon,
          runwayHeadingDeg: parsed.origin?.runwayHeadingDeg !== undefined ? clampNum(parsed.origin.runwayHeadingDeg, 0, 359, 0) : undefined,
          elevationMeters: parsed.origin?.elevationMeters !== undefined ? clampNum(parsed.origin.elevationMeters, 0, 5000, 10) : undefined,
          isCurrentLocation: useCurrent,
        },
        destination: {
          name: String(parsed.destination?.name || destQuery),
          icao: parsed.destination?.icao ? String(parsed.destination.icao).toUpperCase() : undefined,
          lat: destLat,
          lon: destLon,
          runwayHeadingDeg: parsed.destination?.runwayHeadingDeg !== undefined ? clampNum(parsed.destination.runwayHeadingDeg, 0, 359, 70) : undefined,
          elevationMeters: parsed.destination?.elevationMeters !== undefined ? clampNum(parsed.destination.elevationMeters, 0, 5000, 10) : undefined,
        },
        waypoints,
        briefing: String(parsed.briefing || 'AI 自動領航航線已核准'),
        aiBuildings,
        activeWaypointIndex: 0,
        phase: waypoints[0].phase,
        statusLabel: `AI 導航前往 ${String(parsed.destination?.name || destQuery)}`,
      };

        res.json(plan);
      } catch (geminiErr) {
        try {
          const fallbackPlan = planOfflineAiRoute({
            originQuery: String(originQuery || '目前位置'),
            useCurrentLocation: useCurrent,
            originCoords: { lat: curLat, lon: curLon, altitudeMeters: curAlt },
            destQuery: String(destQuery),
            cruiseSpeedKnots: Number(cruiseSpeedKnots) || undefined,
            aircraftId: String(aircraftId || 'f16'),
          });
          res.json(fallbackPlan);
        } catch {
          res.status(502).json({ error: formatGeminiError(geminiErr) });
        }
      }
    } catch (err) {
      res.status(502).json({ error: formatGeminiError(err) });
    }
  });

  // 2. Gemini AI Map & 3D Urban Scenery Optimizer
  app.post('/api/ai/map-enhance', async (req: Request, res: Response) => {
    try {
      const { lat = 25.08, lon = 121.23, themePrompt = '' } = req.body || {};
      const safeLat = clampNum(lat, -85, 85, 25.08);
      const safeLon = clampNum(lon, -180, 180, 121.23);

      const ai = createGeminiClient();
      const prompt = [
        `You are a 3D Earth GIS scenery & architectural optimizer for a realistic flight simulator.`,
        `Target coordinate center: lat=${safeLat.toFixed(4)}, lon=${safeLon.toFixed(4)}.`,
        themePrompt ? `User request/style focus: ${themePrompt}` : '',
        `Tasks:`,
        `1. Recommend subtle natural map lighting/biome enhancement parameters (terrainContrast 0.95..1.25, foliageVibrancy 0.95..1.28, oceanClarity 0.95..1.28) that keep visual parity across the globe without cartoonish exaggeration.`,
        `2. Generate 14 to 24 realistic 3D architectural towers, mid-rise urban blocks, or local landmarks positioned accurately on land near (${safeLat.toFixed(4)}, ${safeLon.toFixed(4)}) within +-0.045 deg, staying strictly away from airport runways.`,
        `3. Provide a brief Traditional Chinese optimization summary (<= 55 characters).`,
      ].join('\n');

      const response = await generateWithTimeoutAndRetry(ai, {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              terrainContrast: { type: Type.NUMBER },
              foliageVibrancy: { type: Type.NUMBER },
              oceanClarity: { type: Type.NUMBER },
              buildings: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    lat: { type: Type.NUMBER },
                    lon: { type: Type.NUMBER },
                    widthM: { type: Type.NUMBER },
                    depthM: { type: Type.NUMBER },
                    heightM: { type: Type.NUMBER },
                    yawDeg: { type: Type.NUMBER },
                    style: { type: Type.STRING },
                    colorHex: { type: Type.STRING },
                  },
                  required: ['name', 'lat', 'lon', 'widthM', 'depthM', 'heightM'],
                },
              },
            },
            required: ['summary', 'terrainContrast', 'foliageVibrancy', 'oceanClarity', 'buildings'],
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim());
      const result: AiMapOptimization = {
        summary: String(parsed.summary || '已完成區域地貌對比與 3D 建築群強化'),
        terrainContrast: clampNum(parsed.terrainContrast, 0.92, 1.3, 1.08),
        foliageVibrancy: clampNum(parsed.foliageVibrancy, 0.92, 1.32, 1.12),
        oceanClarity: clampNum(parsed.oceanClarity, 0.92, 1.32, 1.1),
        buildings: sanitizeBuildings(parsed.buildings, safeLat, safeLon, 'ai_generated'),
      };

      res.json(result);
    } catch (err) {
      res.status(502).json({ error: formatGeminiError(err) });
    }
  });

  // 3. Open3DHK / HK Spatial Building Service (with seamless curated Open3DHK catalog backing)
  app.get('/api/open3dhk/buildings', async (req: Request, res: Response) => {
    const lat = clampNum(req.query.lat, -85, 85, 22.29);
    const lon = clampNum(req.query.lon, -180, 180, 114.165);
    const curated = getCuratedOpen3dHkBuildings();

    if (!isNearHongKongRegion(lat, lon)) {
      res.json({ source: 'open3dhk_curated', buildings: curated });
      return;
    }

    // Attempt live open spatial building footprint augmentation around Victoria Harbour / HK (3.2s budget)
    const liveBuildings: DynamicBuildingSpec[] = [];
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3200);
      const south = (lat - 0.018).toFixed(4);
      const west = (lon - 0.022).toFixed(4);
      const north = (lat + 0.018).toFixed(4);
      const east = (lon + 0.022).toFixed(4);
      const overpassQuery = `[out:json][timeout:3];way["building"]["height"](${south},${west},${north},${east});out center 60;`;
      const resp = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (resp.ok) {
        const json = (await resp.json()) as {
          elements?: Array<{
            id: number;
            center?: { lat: number; lon: number };
            tags?: Record<string, string>;
          }>;
        };
        const elements = Array.isArray(json.elements) ? json.elements : [];
        for (const el of elements) {
          if (!el.center) continue;
          const hRaw = parseFloat(String(el.tags?.height || '').replace(/[^\d.]/g, ''));
          if (!Number.isFinite(hRaw) || hRaw < 28) continue;
          // Keep clear of VHHH runway
          if (Math.abs(el.center.lat - 22.308) < 0.016 && Math.abs(el.center.lon - 113.9185) < 0.032) {
            continue;
          }
          liveBuildings.push({
            id: `open3dhk-live-${el.id}`,
            name: el.tags?.['name:zh'] || el.tags?.name || `Open3DHK #${el.id}`,
            lat: el.center.lat,
            lon: el.center.lon,
            widthM: 36,
            depthM: 36,
            heightM: Math.min(490, hRaw),
            yawDeg: 10,
            style: hRaw > 220 ? 'supertall' : 'tower',
            colorHex: '#ccd8e4',
            source: 'open3dhk_csdi',
          });
        }
      }
    } catch {
      // Fall back cleanly to calibrated Open3DHK curated dataset when external Overpass times out
    }

    const merged = [...curated, ...liveBuildings];
    res.json({
      source: liveBuildings.length > 0 ? 'open3dhk_live_and_curated' : 'open3dhk_curated',
      count: merged.length,
      buildings: merged,
    });
  });

  // 3b. Global Open-Source 3D Building Service (OSM Overpass height/levels/bounds + LRU sector cache + procedural fallback)
  const openBuildingsCache = new Map<
    string,
    { ts: number; source: string; fallbackUsed: boolean; buildings: DynamicBuildingSpec[] }
  >();
  let lastOverpassFetchAt = 0;

  app.get('/api/open-buildings', async (req: Request, res: Response) => {
    const lat = clampNum(req.query.lat, -84.5, 84.5, 25.08);
    const lon = clampNum(req.query.lon, -180, 180, 121.23);
    const requestedSource = String(req.query.source || 'auto_priority');
    const region = resolveRegionRule(lat, lon);
    const sector = quantizeScenerySector(lat, lon);
    const cacheKey = `${sector.sectorKey}:${requestedSource}`;
    const now = Date.now();

    const cached = openBuildingsCache.get(cacheKey);
    if (cached && now - cached.ts < 10 * 60 * 1000) {
      res.json({
        ok: true,
        regionId: region.id,
        regionName: region.name,
        sectorKey: sector.sectorKey,
        source: cached.source,
        fallbackUsed: cached.fallbackUsed,
        count: cached.buildings.length,
        buildings: cached.buildings,
      });
      return;
    }

    if (requestedSource === 'off') {
      res.json({
        ok: true,
        regionId: region.id,
        regionName: region.name,
        sectorKey: sector.sectorKey,
        source: 'off',
        fallbackUsed: false,
        count: 0,
        buildings: [],
      });
      return;
    }

    const buildings: DynamicBuildingSpec[] = [];
    let liveSuccess = false;
    let fallbackUsed = false;

    const wantsLiveOsm =
      requestedSource === 'auto_priority' ||
      requestedSource === 'open3dhk_osm' ||
      requestedSource === 'osm_overpass_3d';

    // Rate-limit external Overpass queries to at most 1 every 1.4 seconds across server
    if (wantsLiveOsm && now - lastOverpassFetchAt > 1400) {
      lastOverpassFetchAt = now;
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);
        const south = (sector.centerLat - 0.015).toFixed(4);
        const west = (sector.centerLon - 0.018).toFixed(4);
        const north = (sector.centerLat + 0.015).toFixed(4);
        const east = (sector.centerLon + 0.018).toFixed(4);
        const overpassQuery = `[out:json][timeout:3];(way["building"]["height"](${south},${west},${north},${east});way["building"]["building:levels"](${south},${west},${north},${east}););out center bb 65;`;
        const resp = await fetch('https://overpass-api.de/api/interpreter', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(overpassQuery)}`,
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (resp.ok) {
          const json = (await resp.json()) as {
            elements?: Array<{
              id: number;
              center?: { lat: number; lon: number };
              bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
              tags?: Record<string, string>;
            }>;
          };
          const elements = Array.isArray(json.elements) ? json.elements : [];
          const cosLat = Math.max(0.25, Math.cos((sector.centerLat * Math.PI) / 180));
          for (const el of elements) {
            if (!el.center) continue;
            if (!isClearedOfAirportCorridors(el.center.lat, el.center.lon, GLOBAL_AIRPORTS)) {
              continue;
            }
            const rawHeight = parseFloat(String(el.tags?.height || '').replace(/[^\d.]/g, ''));
            const rawLevels = parseFloat(
              String(el.tags?.['building:levels'] || '').replace(/[^\d.]/g, '')
            );
            const heightM = Number.isFinite(rawHeight) && rawHeight >= 10
              ? Math.min(540, rawHeight)
              : Number.isFinite(rawLevels) && rawLevels >= 3
              ? Math.min(480, rawLevels * 3.3)
              : NaN;
            if (!Number.isFinite(heightM)) continue;

            let widthM = 32;
            let depthM = 32;
            if (el.bounds) {
              const bLatSpan = Math.abs(el.bounds.maxlat - el.bounds.minlat) * 111320;
              const bLonSpan = Math.abs(el.bounds.maxlon - el.bounds.minlon) * 111320 * cosLat;
              widthM = Math.max(16, Math.min(180, Math.round(bLonSpan || 32)));
              depthM = Math.max(16, Math.min(180, Math.round(bLatSpan || 32)));
            }

            const rawColor =
              typeof el.tags?.['building:colour'] === 'string' &&
              /^#[0-9a-fA-F]{6}$/.test(el.tags['building:colour'])
                ? el.tags['building:colour']
                : '#cfdbe6';

            buildings.push({
              id: `osm-3d-${el.id}`,
              name: el.tags?.['name:zh'] || el.tags?.name || `OSM 3D #${el.id}`,
              lat: Number(el.center.lat.toFixed(5)),
              lon: Number(el.center.lon.toFixed(5)),
              widthM,
              depthM,
              heightM: Math.round(heightM),
              yawDeg: 0,
              style: heightM >= 200 ? 'supertall' : heightM >= 75 ? 'tower' : 'podium',
              colorHex: rawColor,
              source: 'osm_3d',
            });
          }
          if (buildings.length > 0) {
            liveSuccess = true;
          }
        }
      } catch {
        // Fallback cleanly to deterministic terrain-aware procedural 3D buildings
      }
    }

    if (buildings.length === 0 && requestedSource !== 'curated_city_3d') {
      fallbackUsed = wantsLiveOsm;
      const procedural = generateSectorBuildings(sector.latIdx, sector.lonIdx, GLOBAL_AIRPORTS);
      for (const b of procedural) {
        buildings.push({
          ...b,
          source: 'procedural_3d',
        });
      }
    }

    const resolvedSource = liveSuccess
      ? isNearHongKongRegion(lat, lon)
        ? 'open3dhk_osm'
        : 'osm_3d'
      : requestedSource === 'curated_city_3d'
      ? 'curated_city_3d'
      : 'procedural_3d';

    if (openBuildingsCache.size >= 48) {
      const oldestKey = openBuildingsCache.keys().next().value;
      if (oldestKey) openBuildingsCache.delete(oldestKey);
    }
    openBuildingsCache.set(cacheKey, {
      ts: now,
      source: resolvedSource,
      fallbackUsed,
      buildings,
    });

    res.json({
      ok: true,
      regionId: region.id,
      regionName: region.name,
      sectorKey: sector.sectorKey,
      source: resolvedSource,
      fallbackUsed,
      count: buildings.length,
      buildings,
    });
  });

  // 4. Single-File Self-Contained GitHub Pages HTML Exporter
  const singleFilePath = path.resolve(__dirname, 'dist-single/index.html');
  let singleFileBuildInFlight: Promise<string> | null = null;

  const getNewestMtimeMs = (dirPath: string): number => {
    let newest = 0;
    try {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          newest = Math.max(newest, getNewestMtimeMs(full));
        } else if (entry.isFile()) {
          newest = Math.max(newest, fs.statSync(full).mtimeMs);
        }
      }
    } catch {
      // ignore missing directory
    }
    return newest;
  };

  const ensureSingleFileHtml = async (isProduction: boolean): Promise<string> => {
    const exists = fs.existsSync(singleFilePath);
    if (exists) {
      if (isProduction) return singleFilePath;
      const builtMtime = fs.statSync(singleFilePath).mtimeMs;
      const srcNewest = Math.max(
        getNewestMtimeMs(path.resolve(__dirname, 'src')),
        fs.statSync(path.resolve(__dirname, 'index.html')).mtimeMs
      );
      if (builtMtime >= srcNewest) {
        return singleFilePath;
      }
    }

    if (!singleFileBuildInFlight) {
      singleFileBuildInFlight = (async () => {
        const { build } = await import('vite');
        await build({
          configFile: path.resolve(__dirname, 'vite.singlefile.config.ts'),
          logLevel: 'warn',
        });
        if (!fs.existsSync(singleFilePath)) {
          throw new Error('Single-file HTML output was not created.');
        }
        return singleFilePath;
      })().finally(() => {
        singleFileBuildInFlight = null;
      });
    }
    return singleFileBuildInFlight;
  };

  app.get('/api/export-github-html', async (_req: Request, res: Response) => {
    try {
      const htmlPath = await ensureSingleFileHtml(process.env.NODE_ENV === 'production');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="index.html"');
      res.sendFile(htmlPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '單檔 HTML 建置失敗';
      res.status(500).json({ error: msg });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Flight Simulator Express+Vite server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
