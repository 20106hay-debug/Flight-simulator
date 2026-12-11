import { GLOBAL_AIRPORTS } from '../data/globalAirports.ts';
import { getCuratedOpen3dHkBuildings, isNearHongKongRegion } from '../data/open3dHkBuildings.ts';
import { buildDeterministicRoutePlan, resolveLocalEndpoint } from '../physics/aiAutopilot.ts';
import type {
  AiFlightPlan,
  AiMapOptimization,
  AiRouteEndpoint,
  DynamicBuildingSpec,
} from '../types/geofs.ts';

interface CuratedLandmark extends AiRouteEndpoint {
  aliases: string[];
  landmarkHeightM: number;
  style?: DynamicBuildingSpec['style'];
  colorHex?: string;
}

const WORLD_LANDMARKS: CuratedLandmark[] = [
  {
    name: '香港維多利亞港 (Victoria Harbour • Open3DHK)',
    lat: 22.2908,
    lon: 114.1655,
    aliases: ['維多利亞港', '維港', 'victoria harbour', 'victoria', '中環', 'central', '香港市區', 'open3dhk'],
    landmarkHeightM: 412,
    style: 'supertall',
    colorHex: '#d5e2ee',
  },
  {
    name: '台北 101 大樓 (Taipei 101)',
    lat: 25.0339,
    lon: 121.5645,
    aliases: ['台北101', '101', 'taipei 101', '信義區', '台北市區'],
    landmarkHeightM: 508,
    style: 'supertall',
    colorHex: '#b8d4de',
  },
  {
    name: '東京晴空塔 / 東京鐵塔空域 (Tokyo)',
    lat: 35.7101,
    lon: 139.8107,
    aliases: ['晴空塔', 'skytree', '東京鐵塔', 'tokyo tower', '東京市區'],
    landmarkHeightM: 490,
    style: 'supertall',
    colorHex: '#dce6f2',
  },
  {
    name: '富士山火山口 (Mount Fuji)',
    lat: 35.3606,
    lon: 138.7274,
    aliases: ['富士山', 'mt fuji', 'fuji', 'mount fuji'],
    landmarkHeightM: 90,
    style: 'landmark',
    colorHex: '#d4dce6',
  },
  {
    name: '紐約曼哈頓與自由女神 (Manhattan / Statue of Liberty)',
    lat: 40.7128,
    lon: -74.006,
    aliases: ['曼哈頓', 'manhattan', '自由女神', 'statue of liberty', 'nyc', '紐約市區'],
    landmarkHeightM: 460,
    style: 'supertall',
    colorHex: '#cbd6e2',
  },
  {
    name: '舊金山金門大橋 (Golden Gate Bridge)',
    lat: 37.8199,
    lon: -122.4783,
    aliases: ['金門大橋', 'golden gate', '舊金山大橋'],
    landmarkHeightM: 227,
    style: 'bridge_pylon',
    colorHex: '#c45b45',
  },
  {
    name: '巴黎艾菲爾鐵塔 (Eiffel Tower)',
    lat: 48.8584,
    lon: 2.2945,
    aliases: ['艾菲爾鐵塔', '巴黎鐵塔', 'eiffel', 'paris tower'],
    landmarkHeightM: 330,
    style: 'supertall',
    colorHex: '#b6a89a',
  },
  {
    name: '倫敦泰晤士河畔與碎片塔 (The Shard / London)',
    lat: 51.5045,
    lon: -0.0865,
    aliases: ['碎片塔', 'the shard', '倫敦眼', '大笨鐘', 'big ben', '倫敦市區'],
    landmarkHeightM: 310,
    style: 'supertall',
    colorHex: '#c8d9ea',
  },
  {
    name: '杜拜哈里發塔 (Burj Khalifa)',
    lat: 25.1972,
    lon: 55.2744,
    aliases: ['哈里發塔', 'burj khalifa', '杜拜市區', 'dubai downtown'],
    landmarkHeightM: 520,
    style: 'supertall',
    colorHex: '#dbe5ef',
  },
  {
    name: '雪梨歌劇院與港灣大橋 (Sydney Opera House)',
    lat: -33.8568,
    lon: 151.2153,
    aliases: ['雪梨歌劇院', 'sydney opera', '港灣大橋', 'harbour bridge'],
    landmarkHeightM: 134,
    style: 'landmark',
    colorHex: '#e4e8ee',
  },
  {
    name: '新加坡濱海灣金沙 (Marina Bay Sands)',
    lat: 1.2834,
    lon: 103.8607,
    aliases: ['濱海灣', '金沙', 'marina bay', '魚尾獅'],
    landmarkHeightM: 207,
    style: 'landmark',
    colorHex: '#cfd8e3',
  },
];

function deterministicRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function isNearAnyAirportRunway(lat: number, lon: number): boolean {
  return GLOBAL_AIRPORTS.some((apt) => {
    const dLat = Math.abs(lat - apt.lat) * 111320;
    const dLon =
      Math.abs(lon - apt.lon) *
      111320 *
      Math.max(0.2, Math.cos(apt.lat * (Math.PI / 180)));
    return dLat < 1600 && dLon < 2400;
  });
}

function generateLocalUrbanBuildings(
  centerLat: number,
  centerLon: number,
  count: number,
  seedOffset: number,
  radiusDeg: number = 0.036
): DynamicBuildingSpec[] {
  const palette = ['#c7d2de', '#d5dde6', '#b8c6d4', '#cfd7df', '#d8d2c7'];
  const out: DynamicBuildingSpec[] = [];
  for (let i = 0; i < count; i++) {
    const r1 = deterministicRand(seedOffset + i * 5 + 1);
    const r2 = deterministicRand(seedOffset + i * 5 + 2);
    const r3 = deterministicRand(seedOffset + i * 5 + 3);
    const r4 = deterministicRand(seedOffset + i * 5 + 4);

    const lat = Math.max(-84.5, Math.min(84.5, centerLat + (r1 - 0.5) * radiusDeg * 2));
    const lon = ((centerLon + (r2 - 0.5) * radiusDeg * 2 + 540) % 360) - 180;
    if (isNearAnyAirportRunway(lat, lon)) continue;

    const heightM = Math.round(48 + Math.pow(r3, 1.35) * 230);
    out.push({
      id: `local-bldg-${Math.round(centerLat * 100)}-${Math.round(centerLon * 100)}-${i}`,
      name: `3D Urban Tower ${i + 1}`,
      lat,
      lon,
      widthM: Math.round(26 + r4 * 34),
      depthM: Math.round(26 + r3 * 34),
      heightM,
      yawDeg: Math.round((r4 - 0.5) * 60),
      style: heightM > 210 ? 'supertall' : heightM > 120 ? 'tower' : 'podium',
      colorHex: palette[i % palette.length],
      source: 'ai_generated',
    });
  }
  return out;
}

export function resolveOfflineEndpoint(
  query: string,
  currentCoords: { lat: number; lon: number }
): AiRouteEndpoint | null {
  const trimmed = query.trim();
  const q = trimmed.toLowerCase();
  if (!q) return null;

  if (q.includes('目前') || q.includes('現在') || q.includes('current')) {
    return {
      name: '目前飛行位置',
      lat: currentCoords.lat,
      lon: currentCoords.lon,
      isCurrentLocation: true,
    };
  }

  // Coordinate pair fallback: "25.0339, 121.5645"
  const coordMatch = trimmed.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (coordMatch) {
    const lat = Math.max(-84.5, Math.min(84.5, Number(coordMatch[1])));
    const lon = ((Number(coordMatch[2]) + 540) % 360) - 180;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return {
        name: `座標 (${lat.toFixed(3)}°, ${lon.toFixed(3)}°)`,
        lat,
        lon,
      };
    }
  }

  const landmark = WORLD_LANDMARKS.find(
    (lm) =>
      lm.name.toLowerCase().includes(q) ||
      lm.aliases.some((alias) => q.includes(alias.toLowerCase()))
  );
  if (landmark) {
    return {
      name: landmark.name,
      lat: landmark.lat,
      lon: landmark.lon,
    };
  }

  const localMatch = resolveLocalEndpoint(trimmed, GLOBAL_AIRPORTS);
  if (localMatch) return localMatch;

  // Handle composite display strings such as "VHHH 香港國際機場" or "RCTP 桃園"
  const upperTokens = trimmed.toUpperCase().match(/\b[A-Z]{4}\b/g);
  if (upperTokens) {
    for (const token of upperTokens) {
      const byIcao = GLOBAL_AIRPORTS.find((a) => a.icao.toUpperCase() === token);
      if (byIcao) {
        return {
          name: byIcao.name,
          icao: byIcao.icao,
          lat: byIcao.lat,
          lon: byIcao.lon,
          runwayHeadingDeg: byIcao.runwayHeadingDeg,
          elevationMeters: byIcao.elevationMeters,
        };
      }
    }
  }

  const fuzzyApt = GLOBAL_AIRPORTS.find(
    (a) =>
      q.includes(a.icao.toLowerCase()) ||
      q.includes(a.city.toLowerCase()) ||
      a.name.toLowerCase().split(/\s+/).some((w) => w.length >= 2 && q.includes(w))
  );
  if (fuzzyApt) {
    return {
      name: fuzzyApt.name,
      icao: fuzzyApt.icao,
      lat: fuzzyApt.lat,
      lon: fuzzyApt.lon,
      runwayHeadingDeg: fuzzyApt.runwayHeadingDeg,
      elevationMeters: fuzzyApt.elevationMeters,
    };
  }

  return null;
}

export function planOfflineAiRoute(params: {
  originQuery: string;
  useCurrentLocation: boolean;
  originCoords: { lat: number; lon: number; altitudeMeters?: number };
  destQuery: string;
  cruiseSpeedKnots?: number;
  aircraftId?: string;
}): AiFlightPlan {
  const dest = resolveOfflineEndpoint(params.destQuery, params.originCoords);
  if (!dest) {
    throw new Error(
      '找不到該目的地；請輸入機場代碼（如 VHHH、RCTP、RJTT、KJFK）、知名地標（如 維多利亞港、台北101）或「緯度,經度」。'
    );
  }

  const origin: AiRouteEndpoint = params.useCurrentLocation
    ? {
        name: '目前飛行位置',
        lat: params.originCoords.lat,
        lon: params.originCoords.lon,
        isCurrentLocation: true,
      }
    : resolveOfflineEndpoint(params.originQuery, params.originCoords) ?? {
        name: '目前飛行位置',
        lat: params.originCoords.lat,
        lon: params.originCoords.lon,
        isCurrentLocation: true,
      };

  const plan = buildDeterministicRoutePlan(
    origin,
    dest,
    params.cruiseSpeedKnots,
    params.aircraftId
  );

  const buildings: DynamicBuildingSpec[] = [];
  if (isNearHongKongRegion(dest.lat, dest.lon)) {
    buildings.push(...getCuratedOpen3dHkBuildings().slice(0, 40));
  } else {
    const matchedLandmark = WORLD_LANDMARKS.find(
      (lm) => Math.abs(lm.lat - dest.lat) < 0.01 && Math.abs(lm.lon - dest.lon) < 0.01
    );
    if (matchedLandmark && !isNearAnyAirportRunway(matchedLandmark.lat, matchedLandmark.lon)) {
      buildings.push({
        id: `offline-landmark-${Math.round(dest.lat * 1000)}`,
        name: matchedLandmark.name,
        lat: matchedLandmark.lat,
        lon: matchedLandmark.lon,
        widthM: 58,
        depthM: 58,
        heightM: matchedLandmark.landmarkHeightM,
        yawDeg: 15,
        style: matchedLandmark.style ?? 'supertall',
        colorHex: matchedLandmark.colorHex ?? '#d5e2ee',
        source: 'ai_generated',
      });
    }
    buildings.push(
      ...generateLocalUrbanBuildings(
        dest.lat,
        dest.lon,
        8,
        Math.round((dest.lat + 90) * 100 + (dest.lon + 180) * 10),
        0.025
      )
    );
  }

  return {
    ...plan,
    aiBuildings: buildings,
  };
}

export function optimizeMapLocally(
  lat: number,
  lon: number,
  themePrompt: string = ''
): AiMapOptimization {
  const safeLat = Math.max(-84.5, Math.min(84.5, Number.isFinite(lat) ? lat : 25.08));
  const safeLon = ((Number.isFinite(lon) ? lon : 121.23) + 540) % 360 - 180;
  const promptLower = themePrompt.toLowerCase();

  let terrainContrast = 1.09;
  let foliageVibrancy = 1.12;
  let oceanClarity = 1.1;

  if (promptLower.includes('寫實') || promptLower.includes('攝影') || promptLower.includes('satellite')) {
    terrainContrast = 1.14;
    foliageVibrancy = 1.08;
    oceanClarity = 1.15;
  } else if (promptLower.includes('自然') || promptLower.includes('森林') || promptLower.includes('山')) {
    terrainContrast = 1.1;
    foliageVibrancy = 1.2;
    oceanClarity = 1.14;
  }

  const seedBase = Math.round((safeLat + 90) * 131 + (safeLon + 180) * 37);
  const generated = generateLocalUrbanBuildings(safeLat, safeLon, 16, seedBase, 0.038);
  const hkBuildings = isNearHongKongRegion(safeLat, safeLon)
    ? getCuratedOpen3dHkBuildings().slice(0, 32)
    : [];

  return {
    summary: isNearHongKongRegion(safeLat, safeLon)
      ? '已套用 Open3DHK 都市天際線與自然地貌對比強化'
      : '已強化區域衛星地貌對比並生成周邊 3D 建築群',
    terrainContrast,
    foliageVibrancy,
    oceanClarity,
    buildings: [...hkBuildings, ...generated],
  };
}
