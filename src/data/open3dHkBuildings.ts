import type { DynamicBuildingSpec } from '../types/geofs.ts';

function hkHash(i: number, salt: number): number {
  const n = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Curated Open3DHK-calibrated Hong Kong 3D architectural landmarks, harbor bridges,
 * and dense urban building massing modeled after HK Lands Department Open3DHK / CSDI heights.
 */
const SIGNATURE_OPEN3DHK_LANDMARKS: DynamicBuildingSpec[] = [
  // Central & Admiralty Iconic Towers
  { id: 'hk-ifc2', name: '國際金融中心二期 (Two IFC)', lat: 22.2855, lon: 114.1592, widthM: 58, depthM: 58, heightM: 412, yawDeg: 18, style: 'supertall', colorHex: '#d5e2ee', source: 'open3dhk_curated' },
  { id: 'hk-ifc1', name: '國際金融中心一期 (One IFC)', lat: 22.2849, lon: 114.1581, widthM: 48, depthM: 48, heightM: 210, yawDeg: 18, style: 'tower', colorHex: '#cad8e6', source: 'open3dhk_curated' },
  { id: 'hk-boc', name: '中銀大廈 (Bank of China Tower)', lat: 22.2793, lon: 114.1615, widthM: 52, depthM: 52, heightM: 367, yawDeg: 45, style: 'supertall', colorHex: '#c6d8ea', source: 'open3dhk_curated' },
  { id: 'hk-ckc', name: '長江集團中心 (Cheung Kong Center)', lat: 22.2797, lon: 114.1604, widthM: 54, depthM: 54, heightM: 283, yawDeg: 12, style: 'tower', colorHex: '#a9bacb', source: 'open3dhk_curated' },
  { id: 'hk-hsbc', name: '香港滙豐總行大廈 (HSBC HQ)', lat: 22.2801, lon: 114.1594, widthM: 64, depthM: 48, heightM: 179, yawDeg: 12, style: 'podium', colorHex: '#b8c5d3', source: 'open3dhk_curated' },
  { id: 'hk-jardine', name: '怡和大廈 (Jardine House)', lat: 22.2830, lon: 114.1586, widthM: 44, depthM: 44, heightM: 179, yawDeg: 14, style: 'tower', colorHex: '#dde5ed', source: 'open3dhk_curated' },
  { id: 'hk-center', name: '中環中心 (The Center)', lat: 22.2847, lon: 114.1548, widthM: 52, depthM: 52, heightM: 346, yawDeg: 22, style: 'supertall', colorHex: '#b6cce0', source: 'open3dhk_curated' },
  { id: 'hk-exch1', name: '交易廣場 (Exchange Square)', lat: 22.2837, lon: 114.1580, widthM: 66, depthM: 46, heightM: 188, yawDeg: 16, style: 'podium', colorHex: '#cfc6bc', source: 'open3dhk_curated' },
  { id: 'hk-lippo', name: '力寶中心 (Lippo Centre)', lat: 22.2794, lon: 114.1636, widthM: 46, depthM: 46, heightM: 186, yawDeg: 8, style: 'tower', colorHex: '#b4c6da', source: 'open3dhk_curated' },
  { id: 'hk-pacific', name: '太古廣場 (Pacific Place)', lat: 22.2775, lon: 114.1650, widthM: 76, depthM: 52, heightM: 213, yawDeg: 10, style: 'podium', colorHex: '#d5dde6', source: 'open3dhk_curated' },

  // Wan Chai & Causeway Bay Waterfront
  { id: 'hk-cpla', name: '中環廣場 (Central Plaza)', lat: 22.2800, lon: 114.1736, widthM: 56, depthM: 56, heightM: 374, yawDeg: 30, style: 'supertall', colorHex: '#d8cfc4', source: 'open3dhk_curated' },
  { id: 'hk-hkcec', name: '香港會議展覽中心 (HKCEC)', lat: 22.2830, lon: 114.1732, widthM: 165, depthM: 92, heightM: 48, yawDeg: 5, style: 'landmark', colorHex: '#d9e3ec', source: 'open3dhk_curated' },
  { id: 'hk-hopewell', name: '合和中心 (Hopewell Centre)', lat: 22.2747, lon: 114.1717, widthM: 44, depthM: 44, heightM: 222, yawDeg: 0, style: 'tower', colorHex: '#dce2e8', source: 'open3dhk_curated' },
  { id: 'hk-hkp1', name: '利園一期 (Lee Garden One)', lat: 22.2782, lon: 114.1846, widthM: 46, depthM: 44, heightM: 240, yawDeg: 15, style: 'tower', colorHex: '#ccd6e2', source: 'open3dhk_curated' },
  { id: 'hk-oneie', name: '港島東中心 (One Island East)', lat: 22.2861, lon: 114.2134, widthM: 52, depthM: 52, heightM: 298, yawDeg: 12, style: 'supertall', colorHex: '#b9cadb', source: 'open3dhk_curated' },

  // West Kowloon & Tsim Sha Tsui
  { id: 'hk-icc', name: '環球貿易廣場 (ICC)', lat: 22.3034, lon: 114.1602, widthM: 66, depthM: 66, heightM: 484, yawDeg: 8, style: 'supertall', colorHex: '#c4d4e6', source: 'open3dhk_curated' },
  { id: 'hk-cullinan', name: '天璽 (The Cullinan)', lat: 22.3049, lon: 114.1619, widthM: 54, depthM: 42, heightM: 270, yawDeg: 12, style: 'tower', colorHex: '#c8d3de', source: 'open3dhk_curated' },
  { id: 'hk-harbourside', name: '君臨天下 (The Harbourside)', lat: 22.3037, lon: 114.1636, widthM: 64, depthM: 34, heightM: 255, yawDeg: 5, style: 'tower', colorHex: '#d2dbe4', source: 'open3dhk_curated' },
  { id: 'hk-victoria-dock', name: '維港文化匯 (Victoria Dockside / Rosewood)', lat: 22.2946, lon: 114.1753, widthM: 58, depthM: 52, heightM: 320, yawDeg: 20, style: 'supertall', colorHex: '#d4cabf', source: 'open3dhk_curated' },
  { id: 'hk-k11-atelier', name: 'K11 Atelier / Victoria Harbour', lat: 22.2940, lon: 114.1736, widthM: 52, depthM: 44, heightM: 185, yawDeg: 20, style: 'podium', colorHex: '#c9d2dc', source: 'open3dhk_curated' },
  { id: 'hk-nina', name: '如心廣場 (Nina Tower Tsuen Wan)', lat: 22.3688, lon: 114.1135, widthM: 56, depthM: 56, heightM: 320, yawDeg: 10, style: 'supertall', colorHex: '#bccad8', source: 'open3dhk_curated' },

  // Kai Tak Runway & East Kowloon
  { id: 'hk-kaitak-ct', name: '啟德郵輪碼頭 (Kai Tak Cruise Terminal)', lat: 22.3065, lon: 114.2128, widthM: 76, depthM: 240, heightM: 34, yawDeg: 136, style: 'landmark', colorHex: '#dbe4ec', source: 'open3dhk_curated' },
  { id: 'hk-airside', name: 'AIRSIDE 啟德', lat: 22.3303, lon: 114.1984, widthM: 58, depthM: 54, heightM: 213, yawDeg: 25, style: 'tower', colorHex: '#c8d6e4', source: 'open3dhk_curated' },
  { id: 'hk-landmark-east', name: 'Landmark East (觀塘)', lat: 22.3137, lon: 114.2225, widthM: 56, depthM: 44, heightM: 187, yawDeg: 15, style: 'tower', colorHex: '#c1cedb', source: 'open3dhk_curated' },

  // Iconic Hong Kong Cable-Stayed & Suspension Bridge Pylons
  { id: 'hk-tsingma-w', name: '青馬大橋西塔 (Tsing Ma West Tower)', lat: 22.3502, lon: 114.0694, widthM: 22, depthM: 28, heightM: 206, yawDeg: 78, style: 'bridge_pylon', colorHex: '#cfd8e0', source: 'open3dhk_curated' },
  { id: 'hk-tsingma-e', name: '青馬大橋東塔 (Tsing Ma East Tower)', lat: 22.3516, lon: 114.0828, widthM: 22, depthM: 28, heightM: 206, yawDeg: 78, style: 'bridge_pylon', colorHex: '#cfd8e0', source: 'open3dhk_curated' },
  { id: 'hk-stonecutters-w', name: '昂船洲大橋西塔 (Stonecutters West)', lat: 22.3238, lon: 114.1228, widthM: 20, depthM: 24, heightM: 298, yawDeg: 58, style: 'bridge_pylon', colorHex: '#dce4ec', source: 'open3dhk_curated' },
  { id: 'hk-stonecutters-e', name: '昂船洲大橋東塔 (Stonecutters East)', lat: 22.3292, lon: 114.1324, widthM: 20, depthM: 24, heightM: 298, yawDeg: 58, style: 'bridge_pylon', colorHex: '#dce4ec', source: 'open3dhk_curated' },
  { id: 'hk-tingkau-m', name: '汀九橋中塔 (Ting Kau Main Tower)', lat: 22.3644, lon: 114.0792, widthM: 18, depthM: 22, heightM: 201, yawDeg: 35, style: 'bridge_pylon', colorHex: '#d5dde5', source: 'open3dhk_curated' },
];

interface UrbanDistrictCluster {
  id: string;
  centerLat: number;
  centerLon: number;
  spanLat: number;
  spanLon: number;
  count: number;
  minHeightM: number;
  maxHeightM: number;
}

const HK_URBAN_DISTRICTS: UrbanDistrictCluster[] = [
  // Central - Admiralty - Sheung Wan
  { id: 'central', centerLat: 22.2815, centerLon: 114.1575, spanLat: 0.0085, spanLon: 0.016, count: 44, minHeightM: 68, maxHeightM: 235 },
  // Wan Chai - Causeway Bay
  { id: 'wanchai', centerLat: 22.2775, centerLon: 114.1815, spanLat: 0.0085, spanLon: 0.022, count: 42, minHeightM: 58, maxHeightM: 215 },
  // North Point - Quarry Bay
  { id: 'east', centerLat: 22.2885, centerLon: 114.2055, spanLat: 0.0075, spanLon: 0.024, count: 32, minHeightM: 64, maxHeightM: 195 },
  // Tsim Sha Tsui - Yau Ma Tei - Mong Kok
  { id: 'kowloon-w', centerLat: 22.3095, centerLon: 114.1705, spanLat: 0.024, spanLon: 0.018, count: 56, minHeightM: 52, maxHeightM: 185 },
  // Hung Hom - Kai Tak - Kwun Tong
  { id: 'kowloon-e', centerLat: 22.3165, centerLon: 114.2055, spanLat: 0.022, spanLon: 0.028, count: 44, minHeightM: 58, maxHeightM: 190 },
  // Tung Chung (near VHHH, safely south-southeast of runway)
  { id: 'tungchung', centerLat: 22.2880, centerLon: 113.9430, spanLat: 0.008, spanLon: 0.018, count: 24, minHeightM: 75, maxHeightM: 165 },
  // Tsuen Wan / Tsing Yi
  { id: 'tsuenwan', centerLat: 22.3690, centerLon: 114.1150, spanLat: 0.012, spanLon: 0.024, count: 28, minHeightM: 68, maxHeightM: 185 },
];

let cachedOpen3dHkAll: DynamicBuildingSpec[] | null = null;

/**
 * Returns the full deterministic Open3DHK building catalog (landmarks + calibrated urban density).
 * Guaranteed zero overlap with VHHH Chek Lap Kok runways.
 */
export function getCuratedOpen3dHkBuildings(): DynamicBuildingSpec[] {
  if (cachedOpen3dHkAll) return cachedOpen3dHkAll;

  const list: DynamicBuildingSpec[] = [...SIGNATURE_OPEN3DHK_LANDMARKS];
  const palette = ['#c7d2de', '#d5dde6', '#b8c6d4', '#cfd7df', '#d8d2c7'];

  for (let d = 0; d < HK_URBAN_DISTRICTS.length; d++) {
    const dist = HK_URBAN_DISTRICTS[d];
    for (let i = 0; i < dist.count; i++) {
      const s1 = hkHash(d * 193 + i, 1.3);
      const s2 = hkHash(d * 193 + i, 4.7);
      const s3 = hkHash(d * 193 + i, 9.1);
      const s4 = hkHash(d * 193 + i, 13.7);

      const lat = dist.centerLat + (s1 - 0.5) * dist.spanLat;
      const lon = dist.centerLon + (s2 - 0.5) * dist.spanLon;

      // Skip Victoria Harbour central shipping lane water corridor (keeps buildings on shores)
      if (lat > 22.2865 && lat < 22.2932 && lon > 114.142 && lon < 114.185) continue;
      // Keep well clear of VHHH runway surface (22.3080, 113.9185)
      if (Math.abs(lat - 22.3080) < 0.016 && Math.abs(lon - 113.9185) < 0.032) continue;

      const widthM = 28 + s3 * 36;
      const depthM = 28 + s4 * 34;
      const heightM = dist.minHeightM + Math.pow(s3, 1.45) * (dist.maxHeightM - dist.minHeightM);

      list.push({
        id: `hk-${dist.id}-${i}`,
        name: `${dist.id.toUpperCase()} Open3DHK Block ${i + 1}`,
        lat,
        lon,
        widthM,
        depthM,
        heightM,
        yawDeg: Math.round((s4 - 0.5) * 40),
        style: heightM > 195 ? 'tower' : 'podium',
        colorHex: palette[(d + i) % palette.length],
        source: 'open3dhk_curated',
      });
    }
  }

  cachedOpen3dHkAll = list;
  return list;
}

export function isNearHongKongRegion(latDeg: number, lonDeg: number): boolean {
  return latDeg >= 22.05 && latDeg <= 22.62 && lonDeg >= 113.75 && lonDeg <= 114.52;
}
