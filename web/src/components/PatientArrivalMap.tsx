"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Compass,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Plus as PlusIcon,
  WifiOff,
} from "lucide-react";
import type * as LeafletNS from "leaflet";
import { useTheme } from "@/lib/theme-context";
import type { Doctor, OpdSlot, Patient } from "@/types/saathi";

type TrafficLevel = "LIGHT" | "MODERATE" | "HEAVY";

const HOSPITAL_COORDS: [number, number] = [13.0545, 77.5919];

interface NeighborhoodPreset {
  label: string;
  coords: [number, number];
  fallbackPath: [number, number][];
}

const BENGALURU_PRESETS: NeighborhoodPreset[] = [
  {
    label: "Yelahanka New Town",
    coords: [13.1007, 77.5963],
    fallbackPath: [
      [13.1007, 77.5963],
      [13.0902, 77.5956],
      [13.0794, 77.5938],
      [13.0668, 77.5924],
      HOSPITAL_COORDS,
    ],
  },
  {
    label: "Mahadevapura",
    coords: [12.9916, 77.6959],
    fallbackPath: [
      [12.9916, 77.6959],
      [13.0124, 77.6745],
      [13.0365, 77.6462],
      [13.0472, 77.6194],
      HOSPITAL_COORDS,
    ],
  },
  {
    label: "Indiranagar",
    coords: [12.9784, 77.6408],
    fallbackPath: [
      [12.9784, 77.6408],
      [12.9985, 77.6261],
      [13.0218, 77.6114],
      [13.0412, 77.5985],
      HOSPITAL_COORDS,
    ],
  },
  {
    label: "Hebbal Ring Road",
    coords: [13.0358, 77.5970],
    fallbackPath: [
      [13.0358, 77.5970],
      [13.0425, 77.5952],
      [13.0488, 77.5936],
      HOSPITAL_COORDS,
    ],
  },
  {
    label: "Malleshwaram",
    coords: [13.0031, 77.5643],
    fallbackPath: [
      [13.0031, 77.5643],
      [13.0186, 77.5732],
      [13.0351, 77.5818],
      [13.0462, 77.5882],
      HOSPITAL_COORDS,
    ],
  },
];

const TRAFFIC_MULTIPLIER: Record<TrafficLevel, number> = {
  LIGHT: 1.0,
  MODERATE: 1.25,
  HEAVY: 1.6,
};

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(a[0])) *
      Math.cos(toRad(b[0])) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function buildFallbackRoute(
  start: [number, number],
  preset?: NeighborhoodPreset
): { coords: [number, number][]; distanceKm: number; baseMins: number } {
  const coords: [number, number][] = preset
    ? preset.fallbackPath
    : [
        start,
        [
          start[0] + (HOSPITAL_COORDS[0] - start[0]) * 0.35,
          start[1] + (HOSPITAL_COORDS[1] - start[1]) * 0.25,
        ],
        [
          start[0] + (HOSPITAL_COORDS[0] - start[0]) * 0.72,
          start[1] + (HOSPITAL_COORDS[1] - start[1]) * 0.68,
        ],
        HOSPITAL_COORDS,
      ];
  const rawKm = haversineKm(start, HOSPITAL_COORDS) * 1.28;
  const distanceKm = Math.max(0.8, Math.round(rawKm * 10) / 10);
  const baseMins = Math.max(6, Math.round((distanceKm / 24) * 60));
  return { coords, distanceKm, baseMins };
}

function matchPreset(label?: string | null): NeighborhoodPreset {
  if (!label) return BENGALURU_PRESETS[0];
  const lower = label.toLowerCase();
  return (
    BENGALURU_PRESETS.find(
      (p) =>
        p.label.toLowerCase() === lower ||
        p.label.toLowerCase().includes(lower) ||
        lower.includes(p.label.toLowerCase().split(" ")[0])
    ) || BENGALURU_PRESETS[0]
  );
}

function formatClock12h(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface PatientArrivalMapProps {
  patient: Patient;
  slot: OpdSlot | null;
  doctor: Doctor | null;
  queueAhead: number;
  nowMs: number;
  clockOffsetMs: number;
  busy: boolean;
  onUpdateTravel: (payload: {
    location_label: string;
    travel_time_mins: number;
    travel_distance_km: number;
    traffic_level: TrafficLevel;
    traffic_adjusted?: boolean;
  }) => void;
  onJourneyAction?: (action: "ON_MY_WAY" | "RUNNING_LATE") => void;
}

export default function PatientArrivalMap({
  patient,
  slot,
  doctor,
  queueAhead,
  nowMs,
  clockOffsetMs,
  busy,
  onUpdateTravel,
  onJourneyAction,
}: PatientArrivalMapProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const initialPreset = useMemo(
    () => matchPreset(patient.location_label),
    [patient.location_label]
  );

  const [startLabel, setStartLabel] = useState<string>(initialPreset.label);
  const [startCoords, setStartCoords] = useState<[number, number]>(
    initialPreset.coords
  );
  const [traffic, setTraffic] = useState<TrafficLevel>(
    patient.traffic_level || "MODERATE"
  );
  const [routeCoords, setRouteCoords] = useState<[number, number][]>(
    initialPreset.fallbackPath
  );
  const [roadKm, setRoadKm] = useState<number>(
    patient.travel_distance_km || 6.2
  );
  const [baseRoadMins, setBaseRoadMins] = useState<number>(() => {
    const mult = TRAFFIC_MULTIPLIER[patient.traffic_level || "MODERATE"];
    return Math.max(
      5,
      Math.round((patient.travel_time_mins || 24) / mult)
    );
  });
  const [routeSource, setRouteSource] = useState<"OSRM" | "OFFLINE">("OFFLINE");
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<typeof LeafletNS | null>(null);
  const mapRef = useRef<LeafletNS.Map | null>(null);
  const tileLayerRef = useRef<LeafletNS.TileLayer | null>(null);
  const labelLayerRef = useRef<LeafletNS.TileLayer | null>(null);
  const glowLineRef = useRef<LeafletNS.Polyline | null>(null);
  const mainLineRef = useRef<LeafletNS.Polyline | null>(null);
  const hospitalMarkerRef = useRef<LeafletNS.Marker | null>(null);
  const patientMarkerRef = useRef<LeafletNS.Marker | null>(null);
  const routeAnimRef = useRef<number | null>(null);

  useEffect(() => {
    if (patient.location_label && patient.location_label !== "Current GPS") {
      const matched = matchPreset(patient.location_label);
      setStartLabel(matched.label);
      setStartCoords(matched.coords);
    }
    if (patient.traffic_level) {
      setTraffic(patient.traffic_level);
    }
  }, [patient.location_label, patient.traffic_level]);

  const adjustedTravelMins = useMemo(
    () => Math.max(5, Math.round(baseRoadMins * TRAFFIC_MULTIPLIER[traffic])),
    [baseRoadMins, traffic]
  );

  // Fetch real OSRM road route with seamless 2.5s offline fallback
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);
    const preset = BENGALURU_PRESETS.find((p) => p.label === startLabel);
    const [sLat, sLng] = startCoords;
    const [hLat, hLng] = HOSPITAL_COORDS;

    fetch(
      `https://router.project-osrm.org/route/v1/driving/${sLng},${sLat};${hLng},${hLat}?overview=full&geometries=geojson`,
      { signal: controller.signal }
    )
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        const route = data?.routes?.[0];
        const coords: [number, number][] | undefined =
          route?.geometry?.coordinates?.map(
            (pt: [number, number]) => [pt[1], pt[0]] as [number, number]
          );
        if (!coords || coords.length < 2) {
          throw new Error("Empty route geometry");
        }
        const distKm = Math.max(0.8, Math.round((route.distance / 1000) * 10) / 10);
        const mins = Math.max(5, Math.round(route.duration / 60));
        setRouteCoords(coords);
        setRoadKm(distKm);
        setBaseRoadMins(mins);
        setRouteSource("OSRM");
      })
      .catch(() => {
        const fb = buildFallbackRoute(startCoords, preset);
        setRouteCoords(fb.coords);
        setRoadKm(fb.distanceKm);
        setBaseRoadMins(fb.baseMins);
        setRouteSource("OFFLINE");
      })
      .finally(() => {
        window.clearTimeout(timer);
      });

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [startCoords, startLabel]);

  // Initialize Leaflet map once on mount (client-only dynamic import)
  useEffect(() => {
    let destroyed = false;

    (async () => {
      if (!mapContainerRef.current || mapRef.current) return;
      const L = (await import("leaflet")).default;
      if (destroyed || !mapContainerRef.current) return;
      leafletRef.current = L;

      const map = L.map(mapContainerRef.current, {
        center: HOSPITAL_COORDS,
        zoom: 12,
        zoomControl: false,
        attributionControl: false,
      });
      mapRef.current = map;

      const baseTileUrl = isDark
        ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
        : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}";
      const labelTileUrl = isDark
        ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
        : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}";

      tileLayerRef.current = L.tileLayer(baseTileUrl, {
        maxNativeZoom: 16,
        maxZoom: 19,
      }).addTo(map);
      labelLayerRef.current = L.tileLayer(labelTileUrl, {
        maxNativeZoom: 16,
        maxZoom: 19,
      }).addTo(map);

      const hospIcon = L.divIcon({
        className: "",
        iconSize: [34, 34],
        iconAnchor: [17, 17],
        html: `
          <div style="position:relative;width:34px;height:34px;display:flex;align-items:center;justify-content:center;">
            <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(14,107,107,0.24);animation:ping 2s cubic-bezier(0,0,0.2,1) infinite;"></span>
            <span style="position:relative;width:26px;height:26px;border-radius:9999px;background:#0E6B6B;border:2px solid #FFFFFF;color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:15px;box-shadow:0 2px 8px rgba(15,23,42,0.35);">+</span>
          </div>
        `,
      });

      hospitalMarkerRef.current = L.marker(HOSPITAL_COORDS, { icon: hospIcon })
        .addTo(map)
        .bindPopup(
          "<strong>SAATHI Specialty Hospital</strong><br/>Hebbal · OPD Gate 2"
        );

      setTimeout(() => {
        if (!destroyed && mapRef.current) {
          mapRef.current.invalidateSize();
        }
      }, 150);

      setMapReady(true);
    })();

    return () => {
      destroyed = true;
      if (routeAnimRef.current !== null) {
        cancelAnimationFrame(routeAnimRef.current);
      }
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      tileLayerRef.current = null;
      labelLayerRef.current = null;
      glowLineRef.current = null;
      mainLineRef.current = null;
      hospitalMarkerRef.current = null;
      patientMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dynamically swap Esri Light <-> Dark tile layers without destroying map
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!mapReady || !L || !map) return;

    const baseTileUrl = isDark
      ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
      : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}";
    const labelTileUrl = isDark
      ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}"
      : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}";

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    if (labelLayerRef.current) {
      map.removeLayer(labelLayerRef.current);
    }
    tileLayerRef.current = L.tileLayer(baseTileUrl, {
      maxNativeZoom: 16,
      maxZoom: 19,
    }).addTo(map);
    labelLayerRef.current = L.tileLayer(labelTileUrl, {
      maxNativeZoom: 16,
      maxZoom: 19,
    }).addTo(map);
  }, [isDark, mapReady]);

  // Draw / update route polylines, patient pill marker & fit bounds
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!mapReady || !L || !map || routeCoords.length < 2) return;

    if (glowLineRef.current) map.removeLayer(glowLineRef.current);
    if (mainLineRef.current) map.removeLayer(mainLineRef.current);

    const routeColor =
      traffic === "HEAVY" ? "#D97706" : isDark ? "#2DD4BF" : "#0E6B6B";

    glowLineRef.current = L.polyline(routeCoords, {
      color: routeColor,
      weight: 10,
      opacity: 0.22,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(map);

    mainLineRef.current = L.polyline(routeCoords, {
      color: routeColor,
      weight: 4.5,
      opacity: 0.95,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(map);

    const badgeBg = isDark ? "#151A1F" : "#FFFFFF";
    const badgeInk = isDark ? "#E6EAEE" : "#101D24";
    const badgeBorder = routeColor;

    const patientIcon = L.divIcon({
      className: "",
      iconSize: [110, 28],
      iconAnchor: [55, 14],
      html: `
        <div style="display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:9999px;background:${badgeBg};color:${badgeInk};border:2px solid ${badgeBorder};font-family:monospace;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(15,23,42,0.22);">
          <span style="width:7px;height:7px;border-radius:9999px;background:${routeColor};display:inline-block;"></span>
          <span>You · ${adjustedTravelMins}m</span>
        </div>
      `,
    });

    if (patientMarkerRef.current) {
      map.removeLayer(patientMarkerRef.current);
    }
    patientMarkerRef.current = L.marker(routeCoords[0], {
      icon: patientIcon,
    }).addTo(map);

    const bounds = mainLineRef.current.getBounds();
    map.fitBounds(bounds, { padding: [44, 44], maxZoom: 14 });
  }, [mapReady, routeCoords, traffic, isDark, adjustedTravelMins]);

  // Smoothly glide patient marker along road polyline when EN_ROUTE
  useEffect(() => {
    if (routeAnimRef.current !== null) {
      cancelAnimationFrame(routeAnimRef.current);
      routeAnimRef.current = null;
    }
    const marker = patientMarkerRef.current;
    if (!mapReady || !marker || routeCoords.length < 2) return;

    if (slot?.journey_status !== "EN_ROUTE") {
      marker.setLatLng(routeCoords[0]);
      return;
    }

    const startTime = performance.now();
    const cycleMs = 9500;
    const step = (now: number) => {
      const t = ((now - startTime) % cycleMs) / cycleMs;
      const totalSegs = routeCoords.length - 1;
      const scaled = t * totalSegs;
      const idx = Math.min(totalSegs - 1, Math.floor(scaled));
      const frac = scaled - idx;
      const p0 = routeCoords[idx];
      const p1 = routeCoords[idx + 1];
      marker.setLatLng([
        p0[0] + (p1[0] - p0[0]) * frac,
        p0[1] + (p1[1] - p0[1]) * frac,
      ]);
      routeAnimRef.current = requestAnimationFrame(step);
    };
    routeAnimRef.current = requestAnimationFrame(step);

    return () => {
      if (routeAnimRef.current !== null) {
        cancelAnimationFrame(routeAnimRef.current);
        routeAnimRef.current = null;
      }
    };
  }, [mapReady, routeCoords, slot?.journey_status]);

  const handleSelectPreset = useCallback(
    (preset: NeighborhoodPreset) => {
      setGpsNotice(null);
      setStartLabel(preset.label);
      setStartCoords(preset.coords);
      const fb = buildFallbackRoute(preset.coords, preset);
      const adj = Math.max(5, Math.round(fb.baseMins * TRAFFIC_MULTIPLIER[traffic]));
      onUpdateTravel({
        location_label: preset.label,
        travel_time_mins: adj,
        travel_distance_km: fb.distanceKm,
        traffic_level: traffic,
        traffic_adjusted: true,
      });
    },
    [traffic, onUpdateTravel]
  );

  const handleSelectTraffic = useCallback(
    (level: TrafficLevel) => {
      setTraffic(level);
      const adj = Math.max(5, Math.round(baseRoadMins * TRAFFIC_MULTIPLIER[level]));
      onUpdateTravel({
        location_label: startLabel,
        travel_time_mins: adj,
        travel_distance_km: roadKm,
        traffic_level: level,
        traffic_adjusted: true,
      });
    },
    [baseRoadMins, startLabel, roadKm, onUpdateTravel]
  );

  const handleUseGps = () => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGpsNotice("GPS unavailable in this browser — select a neighborhood below.");
      return;
    }
    setGpsNotice("Locating your GPS position...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [
          pos.coords.latitude,
          pos.coords.longitude,
        ];
        setGpsNotice(null);
        setStartLabel("Current GPS");
        setStartCoords(coords);
        const fb = buildFallbackRoute(coords);
        const adj = Math.max(
          5,
          Math.round(fb.baseMins * TRAFFIC_MULTIPLIER[traffic])
        );
        onUpdateTravel({
          location_label: "Current GPS",
          travel_time_mins: adj,
          travel_distance_km: fb.distanceKm,
          traffic_level: traffic,
          traffic_adjusted: true,
        });
      },
      () => {
        setGpsNotice(
          "GPS permission declined — using selected Bengaluru neighborhood."
        );
      },
      { enableHighAccuracy: false, timeout: 4000 }
    );
  };

  const handleRecenter = () => {
    if (mapRef.current && mainLineRef.current) {
      mapRef.current.fitBounds(mainLineRef.current.getBounds(), {
        padding: [44, 44],
        maxZoom: 14,
      });
    }
  };

  const serverNowMs = nowMs + clockOffsetMs;
  const isInRoom = slot?.status === "IN_CONSULTATION";
  const isHeld = slot?.journey_status === "HOLD_EMERGENCY";
  const isEnRoute = slot?.journey_status === "EN_ROUTE";

  const estWaitMins = isInRoom
    ? 0
    : slot?.estimated_wait_mins ??
      Math.round(
        queueAhead * (doctor?.ewma_consult_mins || 11.4) +
          (doctor?.delay_mins || 0)
      );

  const leaveByMs = slot?.leave_by_ts
    ? new Date(slot.leave_by_ts).getTime()
    : serverNowMs + Math.max(0, estWaitMins - adjustedTravelMins) * 60_000;
  const minsUntilLeave = Math.max(
    0,
    Math.round((leaveByMs - serverNowMs) / 60_000)
  );
  const leaveTimeClock = formatClock12h(leaveByMs);

  const statusPill = isInRoom
    ? {
        label: "In Room Now",
        cls: "bg-[var(--ok-bg)] text-[var(--ok)] border-[var(--ok-border)]",
      }
    : isHeld
      ? {
          label: "Paused (Emergency Hold)",
          cls: "bg-[var(--warn-bg)] text-[var(--warn)] border-[var(--warn-border)]",
        }
      : isEnRoute
        ? {
            label: `En Route · ${adjustedTravelMins}m`,
            cls: "bg-[var(--ok-bg)] text-[var(--ok)] border-[var(--ok-border)]",
          }
        : minsUntilLeave === 0
          ? {
              label: "Leave Now",
              cls: "bg-[var(--crit-bg)] text-[var(--crit)] border-[var(--crit-border)]",
            }
          : minsUntilLeave <= 10
            ? {
                label: "Prepare to Leave",
                cls: "bg-[var(--warn-bg)] text-[var(--warn)] border-[var(--warn-border)]",
              }
            : {
                label: "Relax at Home",
                cls: "bg-[var(--ok-bg)] text-[var(--ok)] border-[var(--ok-border)]",
              };

  return (
    <section className="surface-card overflow-hidden p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Navigation className="h-4 w-4 text-[var(--brand)]" />
            <h3 className="text-sm font-semibold text-[var(--text-1)]">
              Live Bengaluru Arrival &amp; Leave-By Route
            </h3>
            <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2 py-0.5 num text-[10px] font-medium text-[var(--text-2)]">
              {routeSource === "OSRM" ? "OSRM Road Geometry" : "Offline Road Fallback"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-2)]">
            Real Bengaluru driving distance synced to{" "}
            <strong>{doctor?.name || "Dr. Kavitha Rao"}</strong>&apos;s{" "}
            {doctor?.ewma_consult_mins?.toFixed(1) || "11.4"}m EWMA pace
          </p>
        </div>

        <span
          className={`rounded-full border px-3 py-1 num text-[11px] font-semibold ${statusPill.cls}`}
        >
          {statusPill.label}
        </span>
      </div>

      {/* Neighborhood & GPS Controls */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {BENGALURU_PRESETS.map((p) => {
            const active = startLabel === p.label;
            return (
              <button
                key={p.label}
                type="button"
                disabled={busy}
                onClick={() => handleSelectPreset(p)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                  active
                    ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                    : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-2)] hover:border-[var(--line-strong)] hover:text-[var(--text-1)]"
                }`}
              >
                <MapPin className="h-3 w-3" />
                <span>{p.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            disabled={busy}
            onClick={handleUseGps}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
              startLabel === "Current GPS"
                ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                : "border-[var(--line-strong)] bg-[var(--bg-2)] text-[var(--text-1)] hover:border-[var(--brand)]"
            }`}
          >
            <LocateFixed className="h-3 w-3 text-[var(--brand)]" />
            <span>Use My Current GPS</span>
          </button>
        </div>

        <div className="inline-flex items-center rounded-lg border border-[var(--line)] bg-[var(--bg-2)] p-0.5">
          {(
            [
              ["LIGHT", "Light 1.0x"],
              ["MODERATE", "Moderate 1.25x"],
              ["HEAVY", "Heavy 1.6x"],
            ] as [TrafficLevel, string][]
          ).map(([lvl, label]) => (
            <button
              key={lvl}
              type="button"
              disabled={busy}
              onClick={() => handleSelectTraffic(lvl)}
              className={`rounded-md px-2.5 py-1 num text-[10px] font-semibold transition ${
                traffic === lvl
                  ? "bg-[var(--bg-1)] text-[var(--text-1)] shadow-sm"
                  : "text-[var(--text-2)] hover:text-[var(--text-1)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {gpsNotice && (
        <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-1.5 text-[11px] text-[var(--warn)]">
          <WifiOff className="h-3.5 w-3.5 shrink-0" />
          <span>{gpsNotice}</span>
        </div>
      )}

      {/* Real Interactive Leaflet Map Canvas */}
      <div className="relative z-0 mt-3 w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg-0)]">
        <div
          ref={mapContainerRef}
          style={{ height: "360px", width: "100%" }}
          className="relative z-0"
        />

        {/* Top-Right Map Zoom & Recenter Controls */}
        <div className="absolute right-3 top-3 z-[400] flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn()}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--bg-1)]/95 text-[var(--text-1)] shadow-sm backdrop-blur-md transition hover:border-[var(--brand)]"
            title="Zoom in"
          >
            <PlusIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut()}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--bg-1)]/95 text-[var(--text-1)] shadow-sm backdrop-blur-md transition hover:border-[var(--brand)]"
            title="Zoom out"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleRecenter}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--bg-1)]/95 text-[var(--brand)] shadow-sm backdrop-blur-md transition hover:border-[var(--brand)]"
            title="Recenter on driving route"
          >
            <Compass className="h-4 w-4" />
          </button>
        </div>

        {/* Bottom Floating Telemetry HUD */}
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-[400]">
          <div className="pointer-events-auto grid grid-cols-1 gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg-1)]/92 p-3 backdrop-blur-md sm:grid-cols-3">
            <div className="rounded-lg border border-[var(--line)] bg-[var(--bg-0)]/90 px-3 py-2">
              <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-3)]">
                Road Distance &amp; ETA
              </div>
              <div className="mt-0.5 num text-sm font-semibold text-[var(--text-1)]">
                {roadKm.toFixed(1)} km · {adjustedTravelMins} min
              </div>
              <div className="text-[10px] text-[var(--text-2)]">
                From {startLabel} ({traffic.toLowerCase()})
              </div>
            </div>

            <div className="rounded-lg border border-[var(--line)] bg-[var(--bg-0)]/90 px-3 py-2">
              <div className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-3)]">
                Live OPD Queue Wait
              </div>
              <div className="mt-0.5 num text-sm font-semibold text-[var(--text-1)]">
                {isInRoom
                  ? "Now in Room"
                  : isHeld
                    ? "Timer Paused"
                    : `${queueAhead} ahead (~${estWaitMins}m)`}
              </div>
              <div className="truncate text-[10px] text-[var(--text-2)]">
                {doctor?.name || "Dr. Kavitha Rao"} · {doctor?.room_no || "Consult 1"}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--brand-border)] bg-[var(--brand-soft)]/95 px-3 py-2">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--brand)]">
                <Clock className="h-3 w-3" />
                <span>Recommended Leave-By</span>
              </div>
              <div
                className="mt-0.5 num text-sm font-bold text-[var(--brand)]"
                suppressHydrationWarning
              >
                {isInRoom
                  ? "Checked In"
                  : isHeld
                    ? "On Hold"
                    : `Leave by ${leaveTimeClock}`}
              </div>
              <div className="num text-[10px] font-semibold text-[var(--text-1)]" suppressHydrationWarning>
                {isInRoom
                  ? doctor?.room_no || "Consult 1"
                  : isHeld
                    ? "Emergency hold active"
                    : minsUntilLeave === 0
                      ? "Leave right now"
                      : `In ${minsUntilLeave} min`}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* At-Home Outpatient Action Strip */}
      {onJourneyAction && slot?.status !== "IN_CONSULTATION" && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] px-3.5 py-2.5">
          <div className="text-xs text-[var(--text-2)]">
            {isEnRoute
              ? `Live status shared with ${doctor?.name || "your doctor"}: En route from ${startLabel} (~${adjustedTravelMins}m).`
              : "Let your clinic know when you leave home, or push your slot back if delayed:"}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || isEnRoute}
              onClick={() => onJourneyAction("ON_MY_WAY")}
              className={`h-8 rounded-lg px-3 text-xs font-semibold transition disabled:opacity-55 ${
                isEnRoute
                  ? "border border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                  : "bg-[var(--brand)] text-[var(--brand-ink)] hover:bg-[var(--brand-hover)]"
              }`}
            >
              {isEnRoute ? "En Route ✓" : "I'm On My Way"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onJourneyAction("RUNNING_LATE")}
              className="h-8 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 text-xs font-semibold text-[var(--warn)] transition hover:opacity-90 disabled:opacity-50"
            >
              Running 15m Late (Auto-Swap)
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
