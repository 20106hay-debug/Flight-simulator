import type { AirportInfo, DynamicBuildingSpec } from '../types/geofs.ts';
import { GLOBAL_AIRPORTS } from './globalAirports.ts';
import { getCuratedOpen3dHkBuildings } from './open3dHkBuildings.ts';
import {
  isInVictoriaHarbourChannel,
  isLandElevationForBuilding,
  sampleProceduralTerrainBiome,
} from '../models/terrainElevation.ts';

function cityHash(i: number, salt: number): number {
  const n = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Curated iconic skyline towers, bridges, and landmarks around major global hub airports.
 * Coordinates are verified clear of active runways and final approach corridors.
 */
const GLOBAL_SIGNATURE_LANDMARKS: DynamicBuildingSpec[] = [
  // Taipei (RCTP / RCSS)
  { id: 'tpe-101', name: '台北 101 (Taipei 101)', lat: 25.0339, lon: 121.5645, widthM: 58, depthM: 58, heightM: 508, yawDeg: 15, style: 'supertall', colorHex: '#bdd4e7', source: 'ai_generated' },
  { id: 'tpe-nanshan', name: '南山廣場 (Taipei Nan Shan Plaza)', lat: 25.0344, lon: 121.5673, widthM: 52, depthM: 48, heightM: 272, yawDeg: 10, style: 'tower', colorHex: '#cbd8e6', source: 'ai_generated' },
  { id: 'tpe-fubon', name: '富邦 A25 (Fubon Xinyi A25)', lat: 25.0389, lon: 121.5684, widthM: 48, depthM: 46, heightM: 266, yawDeg: 5, style: 'tower', colorHex: '#d2dee9', source: 'ai_generated' },
  { id: 'tpe-cathay', name: '國泰置地廣場 (Cathay Landmark)', lat: 25.0402, lon: 121.5666, widthM: 48, depthM: 42, heightM: 212, yawDeg: 5, style: 'tower', colorHex: '#c5d2df', source: 'ai_generated' },
  { id: 'tpe-skl', name: '新光摩天大樓 (Shin Kong Life Tower)', lat: 25.0462, lon: 121.5152, widthM: 46, depthM: 44, heightM: 244, yawDeg: 0, style: 'supertall', colorHex: '#d8cfc6', source: 'ai_generated' },
  { id: 'tpe-sky', name: 'Taipei Sky Tower', lat: 25.0366, lon: 121.5678, widthM: 44, depthM: 44, heightM: 280, yawDeg: 18, style: 'tower', colorHex: '#bccad8', source: 'ai_generated' },
  { id: 'tpe-guandu-bridge', name: '關渡大橋 (Guandu Bridge)', lat: 25.1255, lon: 121.4585, widthM: 18, depthM: 28, heightM: 64, yawDeg: 35, style: 'bridge_pylon', colorHex: '#e11d48', source: 'ai_generated' },

  // Tokyo (RJTT)
  { id: 'tyo-skytree', name: '東京晴空塔 (Tokyo Skytree)', lat: 35.7101, lon: 139.8107, widthM: 46, depthM: 46, heightM: 634, yawDeg: 0, style: 'supertall', colorHex: '#dbe7f3', source: 'ai_generated' },
  { id: 'tyo-tower', name: '東京鐵塔 (Tokyo Tower)', lat: 35.6586, lon: 139.7454, widthM: 38, depthM: 38, heightM: 333, yawDeg: 45, style: 'supertall', colorHex: '#e59f88', source: 'ai_generated' },
  { id: 'tyo-azabudai', name: '麻布台之丘 (Azabudai Hills Mori JP)', lat: 35.6606, lon: 139.7405, widthM: 58, depthM: 54, heightM: 325, yawDeg: 12, style: 'supertall', colorHex: '#cad7e5', source: 'ai_generated' },
  { id: 'tyo-roppongi', name: '六本木新城 (Roppongi Hills Mori)', lat: 35.6604, lon: 139.7292, widthM: 54, depthM: 50, heightM: 238, yawDeg: 20, style: 'tower', colorHex: '#d2dbe4', source: 'ai_generated' },
  { id: 'tyo-tocho', name: '東京都廳 (Tokyo Metro Gov)', lat: 35.6896, lon: 139.6917, widthM: 64, depthM: 44, heightM: 243, yawDeg: 0, style: 'tower', colorHex: '#cbd4de', source: 'ai_generated' },
  { id: 'tyo-rainbow-w', name: '彩虹大橋西塔 (Rainbow Bridge W)', lat: 35.6362, lon: 139.7606, widthM: 18, depthM: 22, heightM: 126, yawDeg: 55, style: 'bridge_pylon', colorHex: '#e2e8f0', source: 'ai_generated' },
  { id: 'tyo-rainbow-e', name: '彩虹大橋東塔 (Rainbow Bridge E)', lat: 35.6352, lon: 139.7662, widthM: 18, depthM: 22, heightM: 126, yawDeg: 55, style: 'bridge_pylon', colorHex: '#e2e8f0', source: 'ai_generated' },
  { id: 'tyo-yokohama', name: '橫濱地標大廈 (Yokohama Landmark)', lat: 35.4548, lon: 139.6313, widthM: 56, depthM: 56, heightM: 296, yawDeg: 15, style: 'supertall', colorHex: '#d6dee7', source: 'ai_generated' },

  // Singapore (WSSS)
  { id: 'sin-mbs-1', name: '濱海灣金沙 1 (Marina Bay Sands 1)', lat: 1.2839, lon: 103.8608, widthM: 36, depthM: 52, heightM: 207, yawDeg: 20, style: 'tower', colorHex: '#d7dfe8', source: 'ai_generated' },
  { id: 'sin-mbs-2', name: '濱海灣金沙 2 (Marina Bay Sands 2)', lat: 1.2832, lon: 103.8604, widthM: 36, depthM: 52, heightM: 207, yawDeg: 20, style: 'tower', colorHex: '#d7dfe8', source: 'ai_generated' },
  { id: 'sin-mbs-3', name: '濱海灣金沙 3 (Marina Bay Sands 3)', lat: 1.2825, lon: 103.8600, widthM: 36, depthM: 52, heightM: 207, yawDeg: 20, style: 'tower', colorHex: '#d7dfe8', source: 'ai_generated' },
  { id: 'sin-guoco', name: '國浩大廈 (Guoco Tower)', lat: 1.2768, lon: 103.8458, widthM: 50, depthM: 48, heightM: 290, yawDeg: 15, style: 'supertall', colorHex: '#c3d3e3', source: 'ai_generated' },
  { id: 'sin-uob', name: '大華銀行大廈 (UOB Plaza)', lat: 1.2855, lon: 103.8498, widthM: 48, depthM: 48, heightM: 280, yawDeg: 35, style: 'tower', colorHex: '#cdd8e4', source: 'ai_generated' },
  { id: 'sin-orp', name: '萊佛士坊一號 (One Raffles Place)', lat: 1.2843, lon: 103.8511, widthM: 46, depthM: 46, heightM: 280, yawDeg: 25, style: 'tower', colorHex: '#d8e0e8', source: 'ai_generated' },

  // New York (KJFK)
  { id: 'nyc-owtc', name: '世界貿易中心一號 (One WTC)', lat: 40.7127, lon: -74.0134, widthM: 60, depthM: 60, heightM: 541, yawDeg: 15, style: 'supertall', colorHex: '#c8daec', source: 'ai_generated' },
  { id: 'nyc-esb', name: '帝國大廈 (Empire State Building)', lat: 40.7484, lon: -73.9857, widthM: 56, depthM: 48, heightM: 381, yawDeg: 29, style: 'supertall', colorHex: '#d9d4cb', source: 'ai_generated' },
  { id: 'nyc-cpt', name: '中央公園塔 (Central Park Tower)', lat: 40.7662, lon: -73.9808, widthM: 44, depthM: 44, heightM: 472, yawDeg: 29, style: 'supertall', colorHex: '#c4d6e8', source: 'ai_generated' },
  { id: 'nyc-hudson', name: '哈德遜廣場 30 號 (30 Hudson Yards)', lat: 40.7538, lon: -74.0005, widthM: 52, depthM: 50, heightM: 387, yawDeg: 29, style: 'supertall', colorHex: '#bfd0e2', source: 'ai_generated' },
  { id: 'nyc-chrysler', name: '克萊斯勒大廈 (Chrysler Building)', lat: 40.7516, lon: -73.9755, widthM: 46, depthM: 46, heightM: 319, yawDeg: 29, style: 'supertall', colorHex: '#dde3ea', source: 'ai_generated' },

  // San Francisco (KSFO)
  { id: 'sfo-salesforce', name: 'Salesforce Tower', lat: 37.7897, lon: -122.3969, widthM: 54, depthM: 54, heightM: 326, yawDeg: 18, style: 'supertall', colorHex: '#cfe0ef', source: 'ai_generated' },
  { id: 'sfo-pyramid', name: '泛美金字塔 (Transamerica Pyramid)', lat: 37.7952, lon: -122.4028, widthM: 52, depthM: 52, heightM: 260, yawDeg: 0, style: 'supertall', colorHex: '#e2e6ea', source: 'ai_generated' },
  { id: 'sfo-ggb-s', name: '金門大橋南塔 (Golden Gate South)', lat: 37.8139, lon: -122.4781, widthM: 22, depthM: 26, heightM: 227, yawDeg: 14, style: 'bridge_pylon', colorHex: '#d16d58', source: 'ai_generated' },
  { id: 'sfo-ggb-n', name: '金門大橋北塔 (Golden Gate North)', lat: 37.8256, lon: -122.4791, widthM: 22, depthM: 26, heightM: 227, yawDeg: 14, style: 'bridge_pylon', colorHex: '#d16d58', source: 'ai_generated' },

  // London (EGLL)
  { id: 'lon-shard', name: '碎片大廈 (The Shard)', lat: 51.5045, lon: -0.0865, widthM: 54, depthM: 54, heightM: 310, yawDeg: 12, style: 'supertall', colorHex: '#cde0f0', source: 'ai_generated' },
  { id: 'lon-22b', name: '22 Bishopsgate', lat: 51.5146, lon: -0.0828, widthM: 52, depthM: 48, heightM: 278, yawDeg: 22, style: 'tower', colorHex: '#c6d6e6', source: 'ai_generated' },
  { id: 'lon-canary', name: 'One Canada Square', lat: 51.5050, lon: -0.0196, widthM: 48, depthM: 48, heightM: 235, yawDeg: 0, style: 'supertall', colorHex: '#d7dfe6', source: 'ai_generated' },
  { id: 'lon-gherkin', name: '30 St Mary Axe (Gherkin)', lat: 51.5145, lon: -0.0803, widthM: 46, depthM: 46, heightM: 180, yawDeg: 0, style: 'tower', colorHex: '#bfd1e0', source: 'ai_generated' },

  // Paris (LFPG)
  { id: 'par-eiffel', name: '艾菲爾鐵塔 (Eiffel Tower)', lat: 48.8584, lon: 2.2945, widthM: 48, depthM: 48, heightM: 330, yawDeg: 45, style: 'supertall', colorHex: '#b8a99a', source: 'ai_generated' },
  { id: 'par-first', name: 'Tour First (La Défense)', lat: 48.8889, lon: 2.2517, widthM: 46, depthM: 44, heightM: 231, yawDeg: 30, style: 'supertall', colorHex: '#c9d7e5', source: 'ai_generated' },
  { id: 'par-montparnasse', name: 'Tour Montparnasse', lat: 48.8421, lon: 2.3219, widthM: 54, depthM: 36, heightM: 210, yawDeg: 15, style: 'tower', colorHex: '#8d97a4', source: 'ai_generated' },

  // Dubai (OMDB)
  { id: 'dxb-burj', name: '哈里發塔 (Burj Khalifa)', lat: 25.1972, lon: 55.2744, widthM: 68, depthM: 68, heightM: 828, yawDeg: 15, style: 'supertall', colorHex: '#d5e4f2', source: 'ai_generated' },
  { id: 'dxb-frame', name: '杜拜相框 (Dubai Frame)', lat: 25.2355, lon: 55.3003, widthM: 95, depthM: 24, heightM: 150, yawDeg: 40, style: 'landmark', colorHex: '#e3c888', source: 'ai_generated' },
  { id: 'dxb-emirates', name: '阿聯酋大廈 (Emirates Towers)', lat: 25.2175, lon: 55.2830, widthM: 52, depthM: 52, heightM: 355, yawDeg: 35, style: 'supertall', colorHex: '#d8dee5', source: 'ai_generated' },
  { id: 'dxb-princess', name: 'Princess Tower', lat: 25.0888, lon: 55.1469, widthM: 48, depthM: 48, heightM: 413, yawDeg: 20, style: 'supertall', colorHex: '#ccd8e4', source: 'ai_generated' },
  { id: 'dxb-baa', name: '帆船酒店 (Burj Al Arab)', lat: 25.1412, lon: 55.1852, widthM: 54, depthM: 42, heightM: 321, yawDeg: 50, style: 'supertall', colorHex: '#e8eef5', source: 'ai_generated' },

  // Sydney (YSSY)
  { id: 'syd-tower', name: '雪梨塔 (Sydney Tower Eye)', lat: -33.8705, lon: 151.2089, widthM: 34, depthM: 34, heightM: 309, yawDeg: 0, style: 'supertall', colorHex: '#e3d8b8', source: 'ai_generated' },
  { id: 'syd-crown', name: '皇冠雪梨 (Crown Sydney)', lat: -33.8628, lon: 151.2015, widthM: 46, depthM: 46, heightM: 271, yawDeg: 15, style: 'supertall', colorHex: '#cad8e6', source: 'ai_generated' },
  { id: 'syd-opera', name: '雪梨歌劇院 (Sydney Opera House)', lat: -33.8568, lon: 151.2153, widthM: 118, depthM: 170, heightM: 65, yawDeg: 12, style: 'landmark', colorHex: '#edf2f7', source: 'ai_generated' },
  { id: 'syd-bridge-s', name: '雪梨港灣大橋南塔 (Harbour Bridge S)', lat: -33.8548, lon: 151.2102, widthM: 24, depthM: 22, heightM: 89, yawDeg: 20, style: 'bridge_pylon', colorHex: '#b8c0c8', source: 'ai_generated' },
  { id: 'syd-bridge-n', name: '雪梨港灣大橋北塔 (Harbour Bridge N)', lat: -33.8504, lon: 151.2112, widthM: 24, depthM: 22, heightM: 89, yawDeg: 20, style: 'bridge_pylon', colorHex: '#b8c0c8', source: 'ai_generated' },
];

interface CityDistrictCluster {
  id: string;
  centerLat: number;
  centerLon: number;
  spanLat: number;
  spanLon: number;
  count: number;
  minHeightM: number;
  maxHeightM: number;
}

const GLOBAL_CITY_CLUSTERS: CityDistrictCluster[] = [
  // Taipei Xinyi & Zhongzheng / Songshan South (safely south of RCSS)
  { id: 'tpe-xinyi', centerLat: 25.0365, centerLon: 121.5640, spanLat: 0.012, spanLon: 0.022, count: 32, minHeightM: 58, maxHeightM: 205 },
  { id: 'tpe-west', centerLat: 25.0435, centerLon: 121.5160, spanLat: 0.014, spanLon: 0.018, count: 24, minHeightM: 48, maxHeightM: 145 },
  { id: 'tpe-qingpu', centerLat: 25.0120, centerLon: 121.2140, spanLat: 0.014, spanLon: 0.024, count: 22, minHeightM: 44, maxHeightM: 118 },
  // Tokyo Minato / Marunouchi / Shinjuku / Waterfront
  { id: 'tyo-minato', centerLat: 35.6620, centerLon: 139.7420, spanLat: 0.026, spanLon: 0.032, count: 44, minHeightM: 75, maxHeightM: 230 },
  { id: 'tyo-marunouchi', centerLat: 35.6820, centerLon: 139.7660, spanLat: 0.018, spanLon: 0.022, count: 32, minHeightM: 80, maxHeightM: 215 },
  { id: 'tyo-shinjuku', centerLat: 35.6905, centerLon: 139.6930, spanLat: 0.014, spanLon: 0.016, count: 28, minHeightM: 90, maxHeightM: 225 },
  // Singapore Marina Bay / Downtown Core
  { id: 'sin-cbd', centerLat: 1.2810, centerLon: 103.8510, spanLat: 0.016, spanLon: 0.020, count: 38, minHeightM: 72, maxHeightM: 245 },
  // New York Midtown & Lower Manhattan
  { id: 'nyc-midtown', centerLat: 40.7540, centerLon: -73.9820, spanLat: 0.024, spanLon: 0.026, count: 48, minHeightM: 95, maxHeightM: 310 },
  { id: 'nyc-fidi', centerLat: 40.7100, centerLon: -74.0090, spanLat: 0.014, spanLon: 0.016, count: 32, minHeightM: 88, maxHeightM: 275 },
  // San Francisco Downtown
  { id: 'sfo-dt', centerLat: 37.7890, centerLon: -122.4000, spanLat: 0.016, spanLon: 0.020, count: 34, minHeightM: 68, maxHeightM: 215 },
  // London City & Canary Wharf
  { id: 'lon-city', centerLat: 51.5130, centerLon: -0.0840, spanLat: 0.014, spanLon: 0.022, count: 30, minHeightM: 64, maxHeightM: 210 },
  { id: 'lon-canary', centerLat: 51.5045, centerLon: -0.0190, spanLat: 0.010, spanLon: 0.016, count: 24, minHeightM: 76, maxHeightM: 220 },
  // Paris La Défense
  { id: 'par-ladefense', centerLat: 48.8915, centerLon: 2.2420, spanLat: 0.012, spanLon: 0.018, count: 28, minHeightM: 75, maxHeightM: 195 },
  // Dubai Sheikh Zayed Road & Marina
  { id: 'dxb-szr', centerLat: 25.2050, centerLon: 55.2760, spanLat: 0.024, spanLon: 0.026, count: 38, minHeightM: 95, maxHeightM: 340 },
  { id: 'dxb-marina', centerLat: 25.0830, centerLon: 55.1440, spanLat: 0.016, spanLon: 0.016, count: 28, minHeightM: 110, maxHeightM: 320 },
  // Sydney CBD / Barangaroo
  { id: 'syd-cbd', centerLat: -33.8660, centerLon: 151.2070, spanLat: 0.016, spanLon: 0.014, count: 34, minHeightM: 68, maxHeightM: 225 },
];

let cachedGlobalBuildings: DynamicBuildingSpec[] | null = null;

function isTooCloseToAirportRunway(lat: number, lon: number, airports: AirportInfo[]): boolean {
  for (let i = 0; i < airports.length; i++) {
    const apt = airports[i];
    const dLatM = (lat - apt.lat) * 111320;
    const dLonM = (lon - apt.lon) * 111320 * Math.cos(apt.lat * (Math.PI / 180));
    const distSq = dLatM * dLatM + dLonM * dLonM;
    // Keep 3.2 km clear around runway center so final approaches and runway aprons remain unobstructed
    if (distSq < 3200 * 3200) return true;
  }
  return false;
}

function isValidLandBuildingSite(lat: number, lon: number, airports: AirportInfo[]): boolean {
  if (isInVictoriaHarbourChannel(lat, lon)) return false;
  const biome = sampleProceduralTerrainBiome(lat, lon, airports);
  return isLandElevationForBuilding(biome.elev, biome.landFactor, 0.32);
}

/**
 * Returns the combined global catalog of 3D city landmarks and urban skyline clusters
 * around all major airports (including Open3DHK curated Hong Kong data).
 * Strictly excludes ocean, sea-level (elevation <= 0), and Victoria Harbour channel positions.
 */
export function buildGlobalAirportCityBuildings(
  airports: AirportInfo[] = GLOBAL_AIRPORTS
): DynamicBuildingSpec[] {
  if (airports === GLOBAL_AIRPORTS && cachedGlobalBuildings) {
    return cachedGlobalBuildings;
  }

  const hkBuildings = getCuratedOpen3dHkBuildings();
  const baseCandidates: DynamicBuildingSpec[] = [...hkBuildings, ...GLOBAL_SIGNATURE_LANDMARKS];
  const list: DynamicBuildingSpec[] = [];
  for (let i = 0; i < baseCandidates.length; i++) {
    const b = baseCandidates[i];
    if (!isValidLandBuildingSite(b.lat, b.lon, airports)) continue;
    list.push(b);
  }
  const palette = ['#c7d2de', '#d5dde6', '#b8c6d4', '#cfd7df', '#d8d2c7'];

  for (let c = 0; c < GLOBAL_CITY_CLUSTERS.length; c++) {
    const cluster = GLOBAL_CITY_CLUSTERS[c];
    for (let i = 0; i < cluster.count; i++) {
      const s1 = cityHash(c * 211 + i, 1.7);
      const s2 = cityHash(c * 211 + i, 5.3);
      const s3 = cityHash(c * 211 + i, 8.9);
      const s4 = cityHash(c * 211 + i, 13.1);

      const lat = cluster.centerLat + (s1 - 0.5) * cluster.spanLat;
      const lon = cluster.centerLon + (s2 - 0.5) * cluster.spanLon;

      if (isTooCloseToAirportRunway(lat, lon, airports)) continue;
      if (!isValidLandBuildingSite(lat, lon, airports)) continue;

      const widthM = 28 + s3 * 36;
      const depthM = 28 + s4 * 34;
      const heightM = cluster.minHeightM + Math.pow(s3, 1.45) * (cluster.maxHeightM - cluster.minHeightM);

      list.push({
        id: `city-${cluster.id}-${i}`,
        name: `${cluster.id.toUpperCase()} Skyline Block ${i + 1}`,
        lat,
        lon,
        widthM,
        depthM,
        heightM,
        yawDeg: Math.round((s4 - 0.5) * 45),
        style: heightM > 205 ? 'tower' : 'podium',
        colorHex: palette[(c + i) % palette.length],
        source: 'ai_generated',
      });
    }
  }

  if (airports === GLOBAL_AIRPORTS) {
    cachedGlobalBuildings = list;
  }
  return list;
}
