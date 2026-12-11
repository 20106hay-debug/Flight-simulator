import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MINIMAP_ZOOM_RANGES_M,
  aggregateMinimapBuildings,
  computeMinimapScaleBar,
  computeRunwayMinimapGeometry,
  findTappedAirportOnMinimap,
  projectGeoToMinimap,
  projectMinimapFlightPlan,
  selectMinimapSatelliteZoom,
} from './minimapMath';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import { planOfflineAiRoute } from './offlineFlightPlanner';
import { DynamicBuildingSpec } from '../types/geofs';

test('projectGeoToMinimap handles North-Up and Heading-Up rotation accurately', () => {
  const centerLat = 25.0;
  const centerLon = 121.0;

  // Target due East (~11.1 km away along equator scaling)
  const targetLat = 25.0;
  const targetLon = 121.1;

  // North-Up: due East should sit on the right (+X) and level vertically (y === 100)
  const northUp = projectGeoToMinimap({
    lat: targetLat,
    lon: targetLon,
    centerLat,
    centerLon,
    headingDeg: 90,
    orientation: 'north-up',
    rangeMeters: 25000,
    widthPx: 200,
    heightPx: 200,
  });
  assert.ok(northUp.x > 120, `Expected East target to +X in North-Up, got x=${northUp.x}`);
  assert.ok(Math.abs(northUp.y - 100) < 1e-6);

  // Heading-Up while flying East (heading 90°): due East target is straight ahead (x ≈ 100, y < 100)!
  const headingUpEast = projectGeoToMinimap({
    lat: targetLat,
    lon: targetLon,
    centerLat,
    centerLon,
    headingDeg: 90,
    orientation: 'heading-up',
    rangeMeters: 25000,
    widthPx: 200,
    heightPx: 200,
  });
  assert.ok(Math.abs(headingUpEast.x - 100) < 1e-4, `Expected dead-ahead x=100, got ${headingUpEast.x}`);
  assert.ok(headingUpEast.y < 80, `Expected dead-ahead target above center (-Y), got y=${headingUpEast.y}`);
});

test('computeRunwayMinimapGeometry and findTappedAirportOnMinimap locate and select nearby airports', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const seg = computeRunwayMinimapGeometry({
    airport: rctp,
    centerLat: rctp.lat,
    centerLon: rctp.lon,
    headingDeg: rctp.runwayHeadingDeg,
    orientation: 'heading-up',
    rangeMeters: 12000,
    widthPx: 240,
    heightPx: 200,
  });
  assert.ok(seg !== null);
  assert.equal(seg.icao, 'RCTP');
  // Runway aligned with aircraft heading in heading-up mode must be vertical (x1 ≈ x2 ≈ cx)
  assert.ok(Math.abs(seg.x1 - seg.cx) < 1e-4 && Math.abs(seg.x2 - seg.cx) < 1e-4);
  assert.ok(seg.y2 < seg.y1, 'Runway heading vector points upward on heading-up canvas');

  const tapped = findTappedAirportOnMinimap(seg.cx + 4, seg.cy - 4, [seg], GLOBAL_AIRPORTS, 20);
  assert.equal(tapped?.icao, 'RCTP');
  const miss = findTappedAirportOnMinimap(10, 10, [seg], GLOBAL_AIRPORTS, 20);
  assert.equal(miss, null);
});

test('computeMinimapScaleBar, aggregateMinimapBuildings, and projectMinimapFlightPlan scale cleanly', () => {
  const sb = computeMinimapScaleBar(MINIMAP_ZOOM_RANGES_M[2], 100);
  assert.ok(sb.barWidthPx >= 20 && sb.barWidthPx <= 95);
  assert.ok(sb.label.includes('km') || sb.label.includes('m'));

  assert.ok(selectMinimapSatelliteZoom(5000) > selectMinimapSatelliteZoom(100000));

  const sampleBuildings: DynamicBuildingSpec[] = [
    {
      id: 'lm-1',
      name: 'Sky Tower',
      lat: 25.0339,
      lon: 121.5645,
      widthM: 50,
      depthM: 50,
      heightM: 420,
      yawDeg: 0,
      style: 'supertall',
      colorHex: '#fff',
    },
    {
      id: 'blk-1',
      name: 'Block A',
      lat: 25.04,
      lon: 121.55,
      widthM: 30,
      depthM: 30,
      heightM: 65,
      yawDeg: 0,
      style: 'podium',
      colorHex: '#ddd',
    },
    {
      id: 'blk-2',
      name: 'Block B',
      lat: 25.0402,
      lon: 121.5502,
      widthM: 30,
      depthM: 30,
      heightM: 80,
      yawDeg: 0,
      style: 'tower',
      colorHex: '#ddd',
    },
    {
      id: 'far-away',
      name: 'Far Tower',
      lat: 35.7,
      lon: 139.8,
      widthM: 50,
      depthM: 50,
      heightM: 350,
      yawDeg: 0,
      style: 'supertall',
      colorHex: '#fff',
    },
  ];

  const hotspots = aggregateMinimapBuildings(sampleBuildings, 25.04, 121.56, 25000);
  assert.ok(hotspots.some((h) => h.isLandmark && h.label === 'Sky Tower'));
  assert.ok(!hotspots.some((h) => h.label === 'Far Tower'), 'Filters out distant landmarks outside range');
  assert.ok(hotspots.some((h) => !h.isLandmark && h.count >= 1), 'Clusters dense urban blocks');

  const plan = planOfflineAiRoute({
    originQuery: 'RCTP',
    useCurrentLocation: false,
    originCoords: { lat: 25.0777, lon: 121.2328 },
    destQuery: 'VHHH',
    cruiseSpeedKnots: 460,
  });
  const routeProj = projectMinimapFlightPlan({
    plan,
    centerLat: 25.0777,
    centerLon: 121.2328,
    headingDeg: 240,
    orientation: 'heading-up',
    rangeMeters: 100000,
    widthPx: 280,
    heightPx: 210,
  });
  assert.equal(routeProj.points.length, plan.waypoints.length);
  assert.ok(routeProj.destDistanceMeters !== null && routeProj.destDistanceMeters > 500000);
});

import {
  isContourBoundary,
  panMinimapGeoCenter,
  parseRunwayEnds,
} from './minimapMath';

test('parseRunwayEnds splits dual designators and infers reciprocal runway numbers', () => {
  assert.deepEqual(parseRunwayEnds('05L/23R'), { rwy1: '05L', rwy2: '23R' });
  assert.deepEqual(parseRunwayEnds('RWY 09L'), { rwy1: '09L', rwy2: '27R' });
});

test('isContourBoundary detects elevation contour crossings across configured levels', () => {
  assert.equal(isContourBoundary(95, 108, 98), true);
  assert.equal(isContourBoundary(150, 180, 220), false);
  assert.equal(isContourBoundary(590, 595, 610), true);
});

test('panMinimapGeoCenter moves map center in geographic coordinates cleanly', () => {
  const movedNorthUp = panMinimapGeoCenter({
    centerLat: 25.0,
    centerLon: 121.0,
    dxPx: 0,
    dyPx: 50,
    headingDeg: 90,
    orientation: 'north-up',
    rangeMeters: 25000,
    widthPx: 200,
    heightPx: 200,
  });
  assert.ok(movedNorthUp.lat > 25.05, 'Dragging down pans North');
  assert.ok(Math.abs(movedNorthUp.lon - 121.0) < 1e-6);

  // Heading East (90°): dragging down (+dyPx) moves along aircraft nose (East)!
  const movedHeadingUp = panMinimapGeoCenter({
    centerLat: 25.0,
    centerLon: 121.0,
    dxPx: 0,
    dyPx: 50,
    headingDeg: 90,
    orientation: 'heading-up',
    rangeMeters: 25000,
    widthPx: 200,
    heightPx: 200,
  });
  assert.ok(movedHeadingUp.lon > 121.05, 'Dragging down in heading-up East pans further East');
});
