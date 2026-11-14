import React, { useEffect, useRef } from 'react';
import { Map as GoogleMap, useMap } from '@vis.gl/react-google-maps';
import { Map3D, MapMode, useMap3D } from '@vis.gl/react-google-maps/3d';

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
  mapLayer: GoogleMapBgLayer;
  cameraPoseRef: React.MutableRefObject<Map3DCameraPose>;
  cameraSyncTickRef: React.MutableRefObject<(() => void) | null>;
  onMap3DError?: () => void;
}

function computeAltitudeZoom(altitudeMeters: number): number {
  const clampedAlt = Math.max(40, Math.min(120000, altitudeMeters));
  const zoom = 20.6 - Math.log2(clampedAlt / 20);
  return Math.max(6, Math.min(18, Math.round(zoom * 2) / 2));
}

const Map2DCameraFollower: React.FC<{
  latitude: number;
  longitude: number;
  altitudeMeters: number;
}> = ({ latitude, longitude, altitudeMeters }) => {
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

    if (
      now - prev.t < 120 &&
      Math.abs(latitude - prev.lat) < 0.0002 &&
      Math.abs(longitude - prev.lng) < 0.0002 &&
      targetZoom === prev.zoom
    ) {
      return;
    }

    lastSyncRef.current = { t: now, lat: latitude, lng: longitude, zoom: targetZoom };
    map.panTo({ lat: latitude, lng: longitude });
    if (map.getZoom() !== targetZoom) {
      map.setZoom(targetZoom);
    }
  }, [map, latitude, longitude, altitudeMeters]);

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
    if (!map3d) return;
    map3d.mode = mapLayer === '3d_satellite' ? MapMode.SATELLITE : MapMode.HYBRID;
  }, [map3d, mapLayer]);

  useEffect(() => {
    if (!map3d) {
      cameraSyncTickRef.current = null;
      return;
    }

    const syncNow = () => {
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
      const clampedAlt = Math.max(4, Math.min(63710000, p.altitude));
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
  mapLayer,
  cameraPoseRef,
  cameraSyncTickRef,
  onMap3DError,
}) => {
  if (mapLayer === '2d_hybrid') {
    return (
      <div className="absolute inset-0 z-0 w-full h-full pointer-events-none select-none overflow-hidden">
        <GoogleMap
          id="flight-bg-map"
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          defaultCenter={{ lat: latitude, lng: longitude }}
          defaultZoom={computeAltitudeZoom(altitudeMeters)}
          mapTypeId="hybrid"
          disableDefaultUI
          gestureHandling="none"
          keyboardShortcuts={false}
          style={{ width: '100%', height: '100%' }}
        />
        <Map2DCameraFollower
          latitude={latitude}
          longitude={longitude}
          altitudeMeters={altitudeMeters}
        />
      </div>
    );
  }

  return (
    <div className="absolute inset-0 z-0 w-full h-full pointer-events-none select-none overflow-hidden bg-sky-900">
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
  );
};
