"use client";

import React, { useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import {
  Float,
  Html,
  Line,
  MeshDistortMaterial,
  OrbitControls,
  Sparkles,
} from "@react-three/drei";
import * as THREE from "three";
import type { LiveEvent, Snapshot, SystemMode } from "@/types/saathi";

interface Saathi3DSceneProps {
  snapshot: Snapshot;
  audioLevel: number;
  activePulse: LiveEvent | null;
}

const ORB_POS: [number, number, number] = [-3.2, 1.55, 0.2];

const NODE_COORDS: Record<string, [number, number, number]> = {
  SAATHI_ORB: ORB_POS,
  "OPD 1": [1.2, 0.35, -1.8],
  "OPD 2": [3.0, 0.35, -1.8],
  "OPD 3": [4.8, 0.35, -1.8],
  "Diagnostics Lab": [1.3, 0.35, 0.2],
  "Ward Gateway": [4.7, 0.35, 0.2],
  "Bed 101": [0.9, 0.32, 2.0],
  "Bed 102": [2.2, 0.32, 2.0],
  "Bed 103": [3.5, 0.32, 2.0],
  "Bed 104": [4.8, 0.32, 2.0],
};

function getModePalette(mode: SystemMode) {
  switch (mode) {
    case "REPLANNING":
      return {
        primary: "#F59E0B",
        secondary: "#14B8A6",
        emissive: "#D97706",
        distort: 0.44,
        speed: 4.2,
      };
    case "CAREBRIDGE_ALERT":
      return {
        primary: "#F59E0B",
        secondary: "#FB923C",
        emissive: "#EA580C",
        distort: 0.34,
        speed: 3.1,
      };
    case "URGENT_OR_KILL_AI":
      return {
        primary: "#EF4444",
        secondary: "#F87171",
        emissive: "#DC2626",
        distort: 0.58,
        speed: 6.2,
      };
    case "LISTENING":
    default:
      return {
        primary: "#06B6D4",
        secondary: "#22D3EE",
        emissive: "#0891B2",
        distort: 0.24,
        speed: 1.9,
      };
  }
}

function NeuralAgentOrb({
  mode,
  audioLevel,
}: {
  mode: SystemMode;
  audioLevel: number;
}) {
  const coreRef = useRef<THREE.Mesh>(null);
  const wireRef = useRef<THREE.Mesh>(null);
  const ring1Ref = useRef<THREE.Mesh>(null);
  const ring2Ref = useRef<THREE.Mesh>(null);
  const shockwaveRef = useRef<THREE.Mesh>(null);

  const palette = getModePalette(mode);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const targetScale = 1 + audioLevel * 0.42;

    if (coreRef.current) {
      coreRef.current.rotation.y += delta * (mode === "REPLANNING" ? 1.4 : 0.45);
      coreRef.current.rotation.x += delta * 0.25;
      coreRef.current.scale.lerp(
        new THREE.Vector3(targetScale, targetScale, targetScale),
        0.16
      );
    }
    if (wireRef.current) {
      wireRef.current.rotation.y -= delta * 0.6;
      wireRef.current.rotation.z += delta * 0.35;
      const wireScale = targetScale * 1.18 + Math.sin(t * palette.speed) * 0.04;
      wireRef.current.scale.set(wireScale, wireScale, wireScale);
    }
    if (ring1Ref.current) {
      ring1Ref.current.rotation.z += delta * (mode === "URGENT_OR_KILL_AI" ? 2.2 : 0.85);
      ring1Ref.current.rotation.x = Math.PI / 2.6 + Math.sin(t * 0.7) * 0.2;
    }
    if (ring2Ref.current) {
      ring2Ref.current.rotation.z -= delta * 1.1;
      ring2Ref.current.rotation.y = Math.cos(t * 0.5) * 0.45;
    }
    if (shockwaveRef.current) {
      const pulse = (t * (mode === "URGENT_OR_KILL_AI" ? 1.8 : 0.8)) % 1;
      const s = 1.2 + pulse * 2.1;
      shockwaveRef.current.scale.set(s, s, s);
      const mat = shockwaveRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity =
        (1 - pulse) * (mode === "URGENT_OR_KILL_AI" ? 0.55 : mode === "CAREBRIDGE_ALERT" ? 0.38 : 0.16);
    }
  });

  return (
    <group position={ORB_POS}>
      <Float speed={2} rotationIntensity={0.25} floatIntensity={0.35}>
        {/* Inner neural core */}
        <mesh ref={coreRef}>
          <icosahedronGeometry args={[1.05, 4]} />
          <MeshDistortMaterial
            color={palette.primary}
            emissive={palette.emissive}
            emissiveIntensity={mode === "URGENT_OR_KILL_AI" ? 1.4 : 0.85}
            roughness={0.18}
            metalness={0.78}
            distort={palette.distort}
            speed={palette.speed}
          />
        </mesh>

        {/* Outer geometric telemetry cage */}
        <mesh ref={wireRef}>
          <icosahedronGeometry args={[1.15, 1]} />
          <meshStandardMaterial
            color={palette.secondary}
            emissive={palette.secondary}
            emissiveIntensity={0.7}
            wireframe
            transparent
            opacity={0.45}
          />
        </mesh>

        {/* Orbiting telemetry rings */}
        <mesh ref={ring1Ref}>
          <torusGeometry args={[1.68, 0.022, 16, 96]} />
          <meshStandardMaterial
            color={palette.secondary}
            emissive={palette.primary}
            emissiveIntensity={1.2}
          />
        </mesh>

        <mesh ref={ring2Ref}>
          <torusGeometry args={[1.95, 0.015, 16, 96]} />
          <meshStandardMaterial
            color="#94A3B8"
            emissive={palette.secondary}
            emissiveIntensity={0.7}
            transparent
            opacity={0.7}
          />
        </mesh>

        {/* State shockwave / beacon ring */}
        <mesh ref={shockwaveRef} rotation={[Math.PI / 2, 0, 0]} position={[0, -0.9, 0]}>
          <ringGeometry args={[0.92, 1.0, 64]} />
          <meshBasicMaterial
            color={palette.primary}
            transparent
            opacity={0.3}
            side={THREE.DoubleSide}
          />
        </mesh>
      </Float>

      <Sparkles
        count={48}
        scale={[4.2, 4.2, 4.2]}
        size={2.2}
        speed={mode === "REPLANNING" ? 1.5 : 0.5}
        color={palette.secondary}
      />

      <Html position={[0, -2.15, 0]} center distanceFactor={11}>
        <div className="pointer-events-none whitespace-nowrap rounded-full border border-white/15 bg-[#06090F]/85 px-3 py-1 text-center backdrop-blur-md shadow-lg">
          <span className="font-mono text-[10px] tracking-widest text-cyan-300 uppercase">
            SAATHI NEURAL ORB · {mode.replace(/_/g, " ")}
          </span>
        </div>
      </Html>
    </group>
  );
}

function PlinthNode({
  position,
  size,
  color,
  title,
  subtitle,
  alertActive = false,
  badgeTone = "cyan",
}: {
  position: [number, number, number];
  size: [number, number, number];
  color: string;
  title: string;
  subtitle: string;
  alertActive?: boolean;
  badgeTone?: "cyan" | "amber" | "crimson" | "emerald";
}) {
  const meshRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    if (meshRef.current && alertActive) {
      const s = 1 + Math.sin(state.clock.elapsedTime * 7) * 0.06;
      meshRef.current.scale.set(s, 1, s);
    } else if (meshRef.current) {
      meshRef.current.scale.set(1, 1, 1);
    }
  });

  const toneClasses = {
    cyan: "border-cyan-400/40 text-cyan-200",
    amber: "border-amber-400/60 text-amber-200",
    crimson: "border-red-500/70 text-red-200",
    emerald: "border-emerald-400/50 text-emerald-200",
  }[badgeTone];

  return (
    <group position={position}>
      {/* Base plinth */}
      <mesh ref={meshRef} castShadow receiveShadow>
        <boxGeometry args={size} />
        <meshStandardMaterial
          color="#0F172A"
          emissive={color}
          emissiveIntensity={alertActive ? 0.65 : 0.22}
          roughness={0.3}
          metalness={0.65}
        />
      </mesh>
      {/* Glowing rim cap */}
      <mesh position={[0, size[1] / 2 + 0.015, 0]}>
        <boxGeometry args={[size[0] * 0.94, 0.03, size[2] * 0.94]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={alertActive ? 1.8 : 0.85}
          transparent
          opacity={0.85}
        />
      </mesh>

      <Html position={[0, size[1] / 2 + 0.42, 0]} center distanceFactor={11}>
        <div
          className={`pointer-events-none whitespace-nowrap rounded-md border bg-[#06090F]/90 px-2 py-0.5 text-center backdrop-blur-md shadow-md ${toneClasses}`}
        >
          <div className="font-mono text-[10px] font-semibold tracking-tight">
            {title}
          </div>
          <div className="font-mono text-[9px] text-slate-300">{subtitle}</div>
        </div>
      </Html>
    </group>
  );
}

function EventPulseArc({ event }: { event: LiveEvent }) {
  const particleRef = useRef<THREE.Mesh>(null);
  const start = NODE_COORDS[event.source_node] || NODE_COORDS["Ward Gateway"];
  const end = NODE_COORDS[event.target_node] || ORB_POS;

  const { curve, points, color } = useMemo(() => {
    const p0 = new THREE.Vector3(...start);
    const p2 = new THREE.Vector3(...end);
    const mid = p0.clone().add(p2).multiplyScalar(0.5);
    mid.y += 2.2;
    const c = new THREE.QuadraticBezierCurve3(p0, mid, p2);
    const pts = c.getPoints(48).map((v) => [v.x, v.y, v.z] as [number, number, number]);

    const arcColor =
      event.severity === "URGENT"
        ? "#EF4444"
        : event.severity === "ALERT"
          ? "#F59E0B"
          : event.severity === "REPLAN"
            ? "#14B8A6"
            : "#06B6D4";

    return { curve: c, points: pts, color: arcColor };
  }, [start, end, event.severity]);

  useFrame((state) => {
    if (particleRef.current) {
      const t = (state.clock.elapsedTime * 1.45) % 1;
      const pos = curve.getPoint(t);
      particleRef.current.position.copy(pos);
    }
  });

  return (
    <group>
      <Line points={points} color={color} lineWidth={2.5} transparent opacity={0.85} />
      <mesh ref={particleRef}>
        <sphereGeometry args={[0.13, 16, 16]} />
        <meshStandardMaterial
          color="#FFFFFF"
          emissive={color}
          emissiveIntensity={2.8}
        />
      </mesh>
    </group>
  );
}

function HospitalSpatialTwin({
  snapshot,
  activePulse,
}: {
  snapshot: Snapshot;
  activePulse: LiveEvent | null;
}) {
  const opd1 = snapshot.doctors.find((d) => d.room_no === "OPD 1");
  const opd2 = snapshot.doctors.find((d) => d.room_no === "OPD 2");
  const opd3 = snapshot.doctors.find((d) => d.room_no === "OPD 3");
  const labReadyCount = snapshot.lab_orders.filter(
    (l) => l.status === "REPORT_READY"
  ).length;
  const gateway = snapshot.device_bindings.find(
    (d) => d.device_id === "Ward_Gateway_01"
  );

  const bedCards = ["101", "102", "103", "104"].map((bedId) => {
    const patient = snapshot.patients.find((p) => p.bed_id === bedId);
    const activeReq = snapshot.assistance_requests.find(
      (r) => r.bed_id === bedId && r.status !== "RESOLVED"
    );
    const isUrgent = activeReq?.status === "ESCALATED";
    const isDelivered = activeReq?.status === "DELIVERED";
    const isFasting = Boolean(patient?.fasting_restriction);

    const color = isUrgent
      ? "#EF4444"
      : isDelivered
        ? "#F59E0B"
        : isFasting
          ? "#F59E0B"
          : "#06B6D4";

    const badgeTone: "cyan" | "amber" | "crimson" | "emerald" = isUrgent
      ? "crimson"
      : isDelivered || isFasting
        ? "amber"
        : "cyan";

    const subtitle = activeReq
      ? `${activeReq.request_type} (${activeReq.status})`
      : isFasting
        ? "NPO / FASTING"
        : patient
          ? patient.name.split(" ")[0]
          : "VACANT";

    return {
      bedId,
      pos: NODE_COORDS[`Bed ${bedId}`],
      color,
      badgeTone,
      subtitle,
      alertActive: Boolean(isUrgent || isDelivered),
    };
  });

  return (
    <group>
      {/* Architectural hospital floor slab */}
      <mesh position={[2.9, -0.08, 0.1]} receiveShadow>
        <boxGeometry args={[6.2, 0.14, 5.6]} />
        <meshStandardMaterial
          color="#090E18"
          roughness={0.7}
          metalness={0.3}
        />
      </mesh>
      <gridHelper args={[6.2, 12, "#1E293B", "#0F172A"]} position={[2.9, 0.0, 0.1]} />

      {/* OPD 1 - Cardiology */}
      <PlinthNode
        position={NODE_COORDS["OPD 1"]}
        size={[1.45, 0.55, 1.15]}
        color={opd1?.status === "DELAYED" ? "#F59E0B" : "#06B6D4"}
        title="OPD 1 · Cardio"
        subtitle={
          opd1?.status === "DELAYED"
            ? `+${opd1.delay_mins}m DELAY`
            : `${opd1?.ewma_consult_mins ?? 14}m EWMA`
        }
        alertActive={opd1?.status === "DELAYED"}
        badgeTone={opd1?.status === "DELAYED" ? "amber" : "cyan"}
      />

      {/* OPD 2 - Orthopedics */}
      <PlinthNode
        position={NODE_COORDS["OPD 2"]}
        size={[1.45, 0.55, 1.15]}
        color={opd2?.status === "DELAYED" ? "#F59E0B" : "#06B6D4"}
        title="OPD 2 · Ortho"
        subtitle={
          opd2?.status === "DELAYED"
            ? `+${opd2.delay_mins}m DELAY`
            : `${opd2?.ewma_consult_mins ?? 12}m EWMA`
        }
        alertActive={opd2?.status === "DELAYED"}
        badgeTone={opd2?.status === "DELAYED" ? "amber" : "cyan"}
      />

      {/* OPD 3 - General Medicine */}
      <PlinthNode
        position={NODE_COORDS["OPD 3"]}
        size={[1.45, 0.55, 1.15]}
        color={opd3?.status === "DELAYED" ? "#F59E0B" : "#06B6D4"}
        title="OPD 3 · GenMed"
        subtitle={
          opd3?.status === "DELAYED"
            ? `+${opd3.delay_mins}m DELAY`
            : `${opd3?.ewma_consult_mins ?? 10}m EWMA`
        }
        alertActive={opd3?.status === "DELAYED"}
        badgeTone={opd3?.status === "DELAYED" ? "amber" : "cyan"}
      />

      {/* Diagnostics Lab */}
      <PlinthNode
        position={NODE_COORDS["Diagnostics Lab"]}
        size={[1.8, 0.52, 1.15]}
        color={labReadyCount > 0 ? "#14B8A6" : "#06B6D4"}
        title="Diagnostics Lab"
        subtitle={
          labReadyCount > 0
            ? `${labReadyCount} REPORT READY`
            : `${snapshot.lab_orders.length} ACTIVE`
        }
        alertActive={labReadyCount > 0}
        badgeTone={labReadyCount > 0 ? "emerald" : "cyan"}
      />

      {/* Ward Gateway */}
      <PlinthNode
        position={NODE_COORDS["Ward Gateway"]}
        size={[1.65, 0.58, 1.15]}
        color={snapshot.kill_ai_mode ? "#EF4444" : "#10B981"}
        title="Ward Gateway"
        subtitle={
          snapshot.serial_mode === "HARDWARE"
            ? `USB ${snapshot.serial_port}`
            : "SIM SERIAL OK"
        }
        alertActive={snapshot.kill_ai_mode}
        badgeTone={snapshot.kill_ai_mode ? "crimson" : "emerald"}
      />

      {/* Beds 101 - 104 */}
      {bedCards.map((b) => (
        <PlinthNode
          key={b.bedId}
          position={b.pos}
          size={[1.05, 0.44, 1.1]}
          color={b.color}
          title={`Bed ${b.bedId}`}
          subtitle={b.subtitle}
          alertActive={b.alertActive}
          badgeTone={b.badgeTone}
        />
      ))}

      {/* Subtle baseline backbone connections */}
      <Line
        points={[ORB_POS, NODE_COORDS["Ward Gateway"]]}
        color="#1E293B"
        lineWidth={1}
        dashed
        dashSize={0.2}
        gapSize={0.15}
      />

      {/* Live animated telemetry arc */}
      {activePulse && <EventPulseArc event={activePulse} />}
    </group>
  );
}

export default function Saathi3DScene({
  snapshot,
  audioLevel,
  activePulse,
}: Saathi3DSceneProps) {
  return (
    <div className="relative h-[430px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#05080E]">
      {/* Subtle HUD overlay inside canvas */}
      <div className="pointer-events-none absolute left-4 top-3 z-10 flex items-center gap-2">
        <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-400" />
        <span className="font-mono text-[11px] tracking-widest text-slate-300 uppercase">
          3D Spatial Hospital Twin · WebGL Live Telemetry
        </span>
      </div>
      <div className="pointer-events-none absolute right-4 top-3 z-10 rounded-md border border-white/10 bg-black/50 px-2.5 py-1 font-mono text-[10px] text-slate-400 backdrop-blur-md">
        Drag to Orbit · Scroll to Zoom
      </div>

      <Canvas
        shadows
        camera={{ position: [1.1, 6.2, 8.8], fov: 42 }}
        dpr={[1, 2]}
      >
        <color attach="background" args={["#05080E"]} />
        <fog attach="fog" args={["#05080E", 12, 26]} />

        <ambientLight intensity={0.48} />
        <pointLight position={[-3.2, 4.5, 2.5]} intensity={2.6} color="#06B6D4" />
        <pointLight position={[3.5, 4.0, 2.0]} intensity={1.8} color="#F59E0B" />
        <directionalLight position={[5, 8, 5]} intensity={0.9} castShadow />

        <NeuralAgentOrb mode={snapshot.system_mode} audioLevel={audioLevel} />
        <HospitalSpatialTwin snapshot={snapshot} activePulse={activePulse} />

        <OrbitControls
          enablePan={false}
          minDistance={5.5}
          maxDistance={15}
          maxPolarAngle={Math.PI / 2.25}
          minPolarAngle={0.35}
          target={[0.9, 0.7, 0.2]}
        />
      </Canvas>
    </div>
  );
}
