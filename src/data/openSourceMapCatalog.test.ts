import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAP_SOURCE_PREFS,
  GLOBAL_MAP_REGION_RULES,
  MAP_SOURCE_PREFS_STORAGE_KEY,
  getMapSourceUrl,
  getTileFallbackChain,
  loadMapSourcePreferences,
  resolveEffectiveMapConfig,
  resolveRegionRule,
  saveMapSourcePreferences,
} from './openSourceMapCatalog';

test('Global bounding-box region routing matches expected priority regions and always falls back to global_default', () => {
  // Hong Kong / Victoria Harbour -> Open3DHK priority
  const hk = resolveRegionRule(22.29, 114.165);
  assert.equal(hk.id, 'hk_prd');
  assert.equal(hk.primaryBuildingSource, 'open3dhk_osm');
  assert.equal(hk.hasLive3dPriority, true);

  // Taipei / Taiwan
  const tw = resolveRegionRule(25.08, 121.23);
  assert.equal(tw.id, 'taiwan');
  assert.equal(tw.primaryMapSource, 'arcgis_imagery');

  // Tokyo -> Japan/Korea
  const jp = resolveRegionRule(35.68, 139.76);
  assert.equal(jp.id, 'japan_korea');
  assert.equal(jp.primaryBuildingSource, 'osm_overpass_3d');

  // London -> Europe
  const eu = resolveRegionRule(51.47, -0.45);
  assert.equal(eu.id, 'europe');

  // New York -> North America
  const na = resolveRegionRule(40.64, -73.77);
  assert.equal(na.id, 'north_america');

  // Arbitrary South Atlantic Ocean & Antarctica -> must resolve cleanly to global_default
  const southAtlantic = resolveRegionRule(-38.5, -22.4);
  assert.equal(southAtlantic.id, 'global_default');

  const southPole = resolveRegionRule(-88.0, 179.9);
  assert.equal(southPole.id, 'global_default');
  assert.ok(GLOBAL_MAP_REGION_RULES.some((r) => r.id === 'global_default'));
});

test('resolveEffectiveMapConfig handles Auto mode vs Manual override and keeps fallback chains intact', () => {
  // Auto mode in Europe
  const autoCfg = resolveEffectiveMapConfig(48.85, 2.35, DEFAULT_MAP_SOURCE_PREFS);
  assert.equal(autoCfg.mode, 'auto');
  assert.equal(autoCfg.region.id, 'europe');
  assert.equal(autoCfg.activeMapSource, 'arcgis_imagery');
  assert.equal(autoCfg.activeBuildingSource, 'osm_overpass_3d');
  assert.ok(autoCfg.mapFallbackChain.includes('procedural_terrain'));

  // Manual override to OpenTopoMap + procedural_3d
  const manualCfg = resolveEffectiveMapConfig(22.29, 114.165, {
    mode: 'manual',
    manualMapSource: 'opentopomap',
    manualBuildingSource: 'procedural_3d',
  });
  assert.equal(manualCfg.mode, 'manual');
  assert.equal(manualCfg.region.id, 'hk_prd');
  assert.equal(manualCfg.activeMapSource, 'opentopomap');
  assert.equal(manualCfg.activeBuildingSource, 'procedural_3d');
  assert.equal(manualCfg.prioritize3dBuildings, false);

  // Tile URLs wrap properly & procedural_terrain yields null
  const osmUrl = getMapSourceUrl('osm_standard', 12, -1, 1750);
  assert.ok(osmUrl && osmUrl.includes('tile.openstreetmap.org/12/4095/1750.png'));
  const darkUrl = getMapSourceUrl('carto_dark', 12, 3420, 1750);
  assert.ok(darkUrl && darkUrl.includes('basemaps.cartocdn.com/rastertiles/dark_all/12/3420/1750.png'));
  assert.equal(getMapSourceUrl('procedural_terrain', 12, 100, 100), null);

  const chain = getTileFallbackChain('opentopomap');
  assert.equal(chain[0], 'opentopomap');
  assert.equal(chain[chain.length - 1], 'procedural_terrain');
});

test('Map source preferences persist safely with memory storage mock and sanitize corrupt payloads', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  saveMapSourcePreferences(
    {
      mode: 'manual',
      manualMapSource: 'carto_voyager',
      manualBuildingSource: 'curated_city_3d',
    },
    mockStorage
  );
  const loaded = loadMapSourcePreferences(mockStorage);
  assert.equal(loaded.mode, 'manual');
  assert.equal(loaded.manualMapSource, 'carto_voyager');
  assert.equal(loaded.manualBuildingSource, 'curated_city_3d');

  // Corrupt payload must safely revert to defaults
  mem.set(MAP_SOURCE_PREFS_STORAGE_KEY, '{bad-json');
  const recovered = loadMapSourcePreferences(mockStorage);
  assert.deepEqual(recovered, DEFAULT_MAP_SOURCE_PREFS);
});
