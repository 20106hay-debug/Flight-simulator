import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGlobalAirportCityBuildings } from './globalCityBuildings';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';

function approxSurfaceDistMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * 111320;
  const dLon = (lon2 - lon1) * 111320 * Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
}

test('buildGlobalAirportCityBuildings populates major global hub skylines while keeping runways unobstructed', () => {
  const buildings = buildGlobalAirportCityBuildings(GLOBAL_AIRPORTS);
  assert.ok(buildings.length >= 250, `Expected rich global 3D urban skyline buildings, got ${buildings.length}`);

  // Landmark presence around major hubs (Taipei, Tokyo, HK, Singapore, NY, SF, London, Paris, Dubai, Sydney)
  const expectedPrefixes = ['tpe-', 'tyo-', 'sin-', 'nyc-', 'sfo-', 'lon-', 'par-', 'dxb-', 'syd-'];
  for (const prefix of expectedPrefixes) {
    assert.ok(
      buildings.some((b) => b.id.startsWith(prefix)),
      `Expected landmarks/clusters with prefix ${prefix}`
    );
  }
  assert.ok(buildings.some((b) => b.id === 'dxb-burj' && b.heightM >= 800));
  assert.ok(buildings.some((b) => b.id === 'tpe-101' && b.heightM >= 500));
  assert.ok(buildings.some((b) => b.id === 'tyo-skytree' && b.heightM >= 600));

  // Verify global non-Open3DHK buildings do not spawn within 3.0 km of any active runway center
  for (const b of buildings) {
    if (b.id.startsWith('hk-') || b.source?.startsWith('open3dhk')) continue;
    for (const apt of GLOBAL_AIRPORTS) {
      const dist = approxSurfaceDistMeters(b.lat, b.lon, apt.lat, apt.lon);
      assert.ok(
        dist >= 3000,
        `Building ${b.id} (${b.name}) at (${b.lat}, ${b.lon}) is too close (${dist.toFixed(0)}m) to ${apt.icao}`
      );
    }
  }
});
