import React, { useEffect, useRef } from 'react';
import { Map as GoogleMap, useMap } from '@vis.gl/react-google-maps';
import { Map3D, MapMode, useMap3D } from '@vis.gl/react-google-maps/3d';
import {
  computeGoogleMapsVisualStyle,
  GoogleMapsTerrainVisualContext,
  GoogleMapsWeatherAtmosphere,
} from '../utils/googleMapsAtmosphere';
import { projectLookAheadLatLon } from '../utils/googleElevationTerrain';

export type GoogleMapBgLayer = '3d_hybrid' | '3d_satellite' | '2d_hybrid';

export interface Map3DCameraPose {
  lat: number;
  lng: number;
  altitude: number;
  heading: number;
  tilt: number;
  roll: number;
  fov: number;
}

interface GoogleMapsBackgroundProps {
  latitude: number;
  longitude: number;
  altitudeMeters: number;
  headingDeg: number;
  pitchDeg?: number;
  rollDeg?: number;
  speedMs?: number;
  mapLayer: GoogleMapBgLayer;
  timeOfDay: 'noon' | 'sunset' | 'night';
  weatherAtmosphere?: GoogleMapsWeatherAtmosphere;
  terrainContext?: GoogleMapsTerrainVisualContext;
  cameraPoseRef: React.MutableRefObject<Map3DCameraPose>;
  cameraSyncTickRef: React.MutableRefObject<(() => void) | null>;
  onMap3DError?: () => void;
}

// Inline SVG procedural tactile noise tiles (zero external requests: fine micro-grain + medium strata)
const MICRO_DETAIL_DATA_URI =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)' opacity='0.58'/%3E%3C/svg%3E\")";

const MACRO_DETAIL_DATA_URI =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='360' height='360'%3E%3Cfilter id='m'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.14' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='360' height='360' filter='url(%23m)' opacity='0.48'/%3E%3C/svg%3E\")";

function computeAltitudeZoom(altitudeMeters: number): number {
  const clampedAlt = Math.max(40, Math.min(120000, altitudeMeters));
  const zoom = 20.6 - Math.log2(clampedAlt / 20);
  return Math.max(6, Math.min(18, Math.round(zoom * 2) / 2));
}

const Map2DCameraFollower: React.FC<{
  latitude: number;
  longitude: number;
  altitudeMeters: number;
  headingDeg: number;
  speedMs: number;
}> = ({ latitude, longitude, altitudeMeters, headingDeg, speedMs }) => {
  const map = useMap('flight-bg-map');
  const lastSyncRef = useRef<{ t: number; lat: number; lng: number; zoom: number }>({
    t: 0,
    lat: latitude,
    lng: longitude,
    zoom: 13,
  });

  useEffect(() => {
    if (!map) return;
    const now = performance.now();
    const targetZoom = computeAltitudeZoom(altitudeMeters);
    const prev = lastSyncRef.current;

    const leadM = speedMs > 55 ? Math.min(1400, (speedMs - 55) * 3.8) : 0;
    const lookTarget = projectLookAheadLatLon(latitude, longitude, headingDeg, leadM);
    const isTeleport =
      Math.abs(lookTarget.lat - prev.lat) > 0.12 || Math.abs(lookTarget.lon - prev.lng) > 0.12;

    if (
      !isTeleport &&
      now - prev.t < 95 &&
      Math.abs(lookTarget.lat - prev.lat) < 0.00018 &&
      Math.abs(lookTarget.lon - prev.lng) < 0.00018 &&
      targetZoom === prev.zoom
    ) {
      return;
    }

    lastSyncRef.current = { t: now, lat: lookTarget.lat, lng: lookTarget.lon, zoom: targetZoom };
    if (isTeleport) {
      map.setCenter({ lat: lookTarget.lat, lng: lookTarget.lon });
    } else {
      map.panTo({ lat: lookTarget.lat, lng: lookTarget.lon });
    }
    if (map.getZoom() !== targetZoom) {
      map.setZoom(targetZoom);
    }
  }, [map, latitude, longitude, altitudeMeters, headingDeg, speedMs]);

  return null;
};

const Map3DCameraFollower: React.FC<{
  mapLayer: '3d_hybrid' | '3d_satellite';
  cameraPoseRef: React.MutableRefObject<Map3DCameraPose>;
  cameraSyncTickRef: React.MutableRefObject<(() => void) | null>;
}> = ({ mapLayer, cameraPoseRef, cameraSyncTickRef }) => {
  const map3d = useMap3D('flight-bg-map-3d');
  const lastSyncedRef = useRef<Map3DCameraPose | null>(null);

  useEffect(() => {
    if (!map3d || !map3d.isConnected) return;
    try {
      map3d.mode = mapLayer === '3d_satellite' ? MapMode.SATELLITE : MapMode.HYBRID;
    } catch {
      // Ignore transient Map3DElement mode assignment errors during initialization/teardown
    }
  }, [map3d, mapLayer]);

  useEffect(() => {
    if (!map3d) {
      cameraSyncTickRef.current = null;
      return;
    }

    const syncNow = () => {
      if (!map3d.isConnected) return;
      const p = cameraPoseRef.current;
      if (
        !Number.isFinite(p.lat) ||
        !Number.isFinite(p.lng) ||
        !Number.isFinite(p.altitude) ||
        !Number.isFinite(p.heading) ||
        !Number.isFinite(p.tilt) ||
        !Number.isFinite(p.roll)
      ) {
        return;
      }

      const normHeading = ((p.heading % 360) + 360) % 360;
      const clampedAlt = Math.max(0.5, Math.min(63710000, p.altitude));
      const clampedTilt = Math.max(0, Math.min(180, p.tilt));
      const clampedFov = Math.max(5, Math.min(80, p.fov));

      const prev = lastSyncedRef.current;
      if (
        prev &&
        Math.abs(prev.lat - p.lat) < 1e-7 &&
        Math.abs(prev.lng - p.lng) < 1e-7 &&
        Math.abs(prev.altitude - clampedAlt) < 0.05 &&
        Math.abs(prev.heading - normHeading) < 0.02 &&
        Math.abs(prev.tilt - clampedTilt) < 0.02 &&
        Math.abs(prev.roll - p.roll) < 0.02 &&
        Math.abs(prev.fov - clampedFov) < 0.1
      ) {
        return;
      }

      lastSyncedRef.current = {
        lat: p.lat,
        lng: p.lng,
        altitude: clampedAlt,
        heading: normHeading,
        tilt: clampedTilt,
        roll: p.roll,
        fov: clampedFov,
      };

      try {
        map3d.cameraPosition = {
          lat: p.lat,
          lng: p.lng,
          altitude: clampedAlt,
        };
        map3d.heading = normHeading;
        map3d.tilt = clampedTilt;
        map3d.roll = p.roll;
        map3d.fov = clampedFov;
      } catch {
        // Ignore transient Map3DElement property errors during initialization/teardown
      }
    };

    syncNow();
    cameraSyncTickRef.current = syncNow;

    return () => {
      cameraSyncTickRef.current = null;
      lastSyncedRef.current = null;
    };
  }, [map3d, cameraPoseRef, cameraSyncTickRef]);

  return null;
};

export const GoogleMapsBackground: React.FC<GoogleMapsBackgroundProps> = ({
  latitude,
  longitude,
  altitudeMeters,
  headingDeg,
  pitchDeg = 0,
  rollDeg = 0,
  speedMs = 0,
  mapLayer,
  timeOfDay,
  weatherAtmosphere,
  terrainContext,
  cameraPoseRef,
  cameraSyncTickRef,
  onMap3DError,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const visual = computeGoogleMapsVisualStyle({
    timeOfDay,
    altitudeMeters,
    headingDeg,
    pitchDeg,
    rollDeg,
    weatherAtmosphere,
    terrainContext,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapLayer === '2d_hybrid') return;
    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      onMap3DError?.();
    };
    el.addEventListener('webglcontextlost', handleContextLost, true);
    return () => {
      el.removeEventListener('webglcontextlost', handleContextLost, true);
    };
  }, [mapLayer, onMap3DError]);

  const renderAtmosphereOverlays = () => (
    <>
      {visual.macroDetailOpacity > 0.005 && (
        <div
          className="absolute inset-0 pointer-events-none mix-blend-soft-light"
          style={{
            opacity: visual.macroDetailOpacity,
            backgroundImage: MACRO_DETAIL_DATA_URI,
            backgroundSize: '420px 420px',
          }}
        />
      )}
      {visual.detailOverlayOpacity > 0.005 && (
        <div
          className="absolute inset-0 pointer-events-none mix-blend-overlay"
          style={{
            opacity: visual.detailOverlayOpacity,
            backgroundImage: MICRO_DETAIL_DATA_URI,
            backgroundSize: '180px 180px',
          }}
        />
      )}
      {visual.wetSpecularOpacity > 0.01 && (
        <div
          className="absolute inset-0 pointer-events-none mix-blend-screen"
          style={{
            opacity: visual.wetSpecularOpacity,
            background:
              'linear-gradient(180deg, rgba(160,196,232,0) 45%, rgba(186,216,245,0.45) 78%, rgba(205,228,250,0.2) 100%)',
          }}
        />
      )}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-500"
        style={{ background: visual.atmosphereGradient }}
      />
      {visual.coastalMistGradient !== 'none' && (
        <div
          className="absolute inset-0 pointer-events-none transition-opacity duration-500"
          style={{ background: visual.coastalMistGradient }}
        />
      )}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-500"
        style={{ background: visual.horizonFogGradient }}
      />
      {visual.solarGlowGradient !== 'none' && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ background: visual.solarGlowGradient }}
        />
      )}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          opacity: visual.nightVignetteOpacity,
          background:
            'radial-gradient(circle at 50% 45%, rgba(0,0,0,0) 48%, rgba(2,6,23,0.72) 100%)',
        }}
      />
      {visual.lightningOverlayOpacity > 0.01 && (
        <div
          className="absolute inset-0 pointer-events-none bg-sky-100"
          style={{ opacity: visual.lightningOverlayOpacity }}
        />
      )}
    </>
  );

  if (mapLayer === '2d_hybrid') {
    return (
      <div className="absolute inset-0 z-0 w-full h-full pointer-events-none select-none overflow-hidden bg-slate-950">
        <div
          className="w-full h-full transition-all duration-500"
          style={{
            filter: visual.filterCss,
            transform: `perspective(960px) rotateX(${visual.map2dTiltDeg}deg) scale(1.26)`,
            transformOrigin: 'center 70%',
          }}
        >
          <GoogleMap
            id="flight-bg-map"
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            defaultCenter={{ lat: latitude, lng: longitude }}
            defaultZoom={computeAltitudeZoom(altitudeMeters)}
            mapTypeId="satellite"
            disableDefaultUI
            gestureHandling="none"
            keyboardShortcuts={false}
            style={{ width: '100%', height: '100%' }}
          />
          <Map2DCameraFollower
            latitude={latitude}
            longitude={longitude}
            altitudeMeters={altitudeMeters}
            headingDeg={headingDeg}
            speedMs={speedMs}
          />
        </div>
        {renderAtmosphereOverlays()}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-0 w-full h-full pointer-events-none select-none overflow-hidden bg-slate-950"
    >
      <div className="w-full h-full transition-all duration-500" style={{ filter: visual.filterCss }}>
        <Map3D
          id="flight-bg-map-3d"
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          mode={mapLayer === '3d_satellite' ? MapMode.SATELLITE : MapMode.HYBRID}
          defaultCenter={{ lat: latitude, lng: longitude, altitude: 0 }}
          defaultRange={Math.max(400, altitudeMeters)}
          defaultHeading={headingDeg}
          defaultTilt={78}
          defaultRoll={0}
          defaultUIHidden
          gestureHandling="AUTO"
          onError={() => onMap3DError?.()}
          style={{ width: '100%', height: '100%' }}
        >
          <Map3DCameraFollower
            mapLayer={mapLayer}
            cameraPoseRef={cameraPoseRef}
            cameraSyncTickRef={cameraSyncTickRef}
          />
        </Map3D>
      </div>
      {renderAtmosphereOverlays()}
    </div>
  );
};
