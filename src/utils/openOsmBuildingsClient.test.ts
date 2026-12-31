import test from 'node:test';
import assert from 'node:assert/strict';
import { GLOBAL_AIRPORTS } from '../data/globalAirports.ts';
import {
  OpenOsmBuildingsClient,
  parseOverpassBuildingsPayload,
} from './openOsmBuildingsClient.ts';

test('parseOverpassBuildingsPayload extracts building height/levels/bounds and filters airport runways', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const parsed = parseOverpassBuildingsPayload(
    {
      elements: [
        // Safe urban tower away from runway
        {
          id: 101,
          center: { lat: 25.0339, lon: 121.5645 },
          bounds: { minlat: 25.0335, minlon: 121.564, maxlat: 25.0343, maxlon: 121.565 },
          tags: {
            name: 'Taipei 101',
            height: '508 m',
            'building:colour': '#9fb8cc',
          },
        },
        // Levels-only mid-rise building on Taipei land (outside RCSS 0m flatten zone)
        {
          id: 102,
          center: { lat: 25.03, lon: 121.562 },
          tags: {
            'building:levels': '25',
          },
        },
        // Unsafe obstacle right on RCTP runway -> must be filtered out
        {
          id: 103,
          center: { lat: rctp.lat, lon: rctp.lon },
          tags: {
            height: '95',
          },
        },
        // Ocean / Victoria Harbour shipping channel obstacle -> must be filtered out
        {
          id: 104,
          center: { lat: 22.2902, lon: 114.170 },
          tags: {
            height: '120',
          },
        },
      ],
    },
    25.035,
    GLOBAL_AIRPORTS
  );

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].heightM, 508);
  assert.equal(parsed[0].style, 'supertall');
  assert.equal(parsed[0].colorHex, '#9fb8cc');
  assert.equal(parsed[1].heightM, 83);
  assert.equal(parsed[1].style, 'tower');
});

test('OpenOsmBuildingsClient works directly via Overpass on static hosts without Express /api backend', async () => {
  const requestedUrls: string[] = [];
  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requestedUrls.push(url);
    // Simulate static host (GitHub Pages): /api/* returns 404 HTML
    if (url.startsWith('/api/')) {
      return new Response('<html>404 Not Found</html>', {
        status: 404,
        headers: { 'content-type': 'text/html' },
      });
    }
    // Overpass direct CORS response
    return new Response(
      JSON.stringify({
        elements: [
          {
            id: 9001,
            center: { lat: 35.6586, lon: 139.7454 },
            tags: { name: 'Tokyo Landmark', height: '240' },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  const client = new OpenOsmBuildingsClient(mockFetch);
  const res = await client.fetchSectorBuildings(
    35.6586,
    139.7454,
    'osm_overpass_3d',
    GLOBAL_AIRPORTS
  );

  assert.equal(res.fallbackUsed, false);
  assert.equal(res.source, 'osm_3d');
  assert.equal(res.buildings.length, 1);
  assert.equal(res.buildings[0].heightM, 240);

  // Subsequent query in another sector skips /api/* completely once static host detected
  const res2 = await client.fetchSectorBuildings(
    48.8566,
    2.3522,
    'auto_priority',
    GLOBAL_AIRPORTS
  );
  assert.ok(res2.buildings.length >= 0);
  const apiCalls = requestedUrls.filter((u) => u.startsWith('/api/'));
  assert.equal(apiCalls.length, 1, 'Should not repeat failing /api probes on static hosts');
});
