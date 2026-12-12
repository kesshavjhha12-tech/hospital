"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, Line, OrthographicCamera } from "@react-three/drei";
import * as THREE from "three";
import SaathiMascot3D from "@/components/SaathiMascot3D";
import StatusBadge from "@/components/StatusBadge";
import type { ThemeMode } from "@/lib/theme-context";
import type {
  AgentMode,
  SemanticStatus,
  Snapshot,
  SparkEvent,
} from "@/types/saathi";

interface SaathiAgentStageProps {
  snapshot: Snapshot;
  layout?: "twin" | "full";
  selectedEntityKey?: string | null;
  activeSpark: SparkEvent | null;
  analyser: AnalyserNode | null;
  micActive: boolean;
  detectedLang?: string | null;
  replanStats?: { moved: number; total: number } | null;
  themeMode?: ThemeMode;
  onSelectNode?: (nodeId: string) => void;
}

export function deriveAgentState(
  snapshot: Snapshot,
  isListening: boolean
): AgentMode {
  if (!snapshot.cloud_ai_enabled || snapshot.agent_mode === "KILL_AI_OFFLINE") {
    return "KILL_AI_OFFLINE";
  }
  const hasCritCarebridge = snapshot.assistance_requests.some(
    (r) =>
      r.status === "ESCALATED" ||
      (r.status === "DELIVERED" && Boolean(r.clinical_warning))
  );
  if (hasCritCarebridge || snapshot.agent_mode === "CAREBRIDGE_ALERT") {
    return "CAREBRIDGE_ALERT";
  }
  if (isListening || snapshot.agent_mode === "LISTENING_MULTILINGUAL") {
    return "LISTENING_MULTILINGUAL";
  }
  if (snapshot.agent_mode === "REPLANNING_QUEUE") {
    return "REPLANNING_QUEUE";
  }
  return "IDLE";
}

const MODE_COLORS: Record<AgentMode, { hex: string; status: SemanticStatus }> = {
  IDLE: { hex: "#0E6B6B", status: "INFO" },
  LISTENING_MULTILINGUAL: { hex: "#059669", status: "OK" },
  REPLANNING_QUEUE: { hex: "#D97706", status: "WARN" },
  CAREBRIDGE_ALERT: { hex: "#D97706", status: "WARN" },
  KILL_AI_OFFLINE: { hex: "#DC2626", status: "CRIT" },
};

const NODE_POS: Record<string, [number, number, number]> = {
  Reception: [-5.6, 0.2, -2.0],
  Waiting: [-5.6, 0.2, 0.4],
  "Consult 1": [-3.4, 0.2, -2.2],
  "Consult 2": [-3.4, 0.2, -0.4],
  "Consult 3": [-3.4, 0.2, 1.4],
  Lab: [-1.4, 0.2, -1.6],
  Backend: [0.0, 0.25, 0.4],
  Gateway: [2.1, 0.25, -1.7],
  "Bed 101": [2.2, 0.2, 0.2],
  "Bed 102": [3.5, 0.2, 0.2],
  "Bed 103": [4.8, 0.2, 0.2],
  "Bed 104": [6.1, 0.2, 0.2],
  "Bed 105": [2.2, 0.2, 1.9],
  "Bed 106": [3.5, 0.2, 1.9],
  "Bed 107": [4.8, 0.2, 1.9],
  "Bed 108": [6.1, 0.2, 1.9],
};

function CameraFocusRig({
  focusNode,
  defaultZoom,
}: {
  focusNode: string | null;
  defaultZoom: number;
}) {
  const { camera } = useThree();
  const targetLook = useRef(new THREE.Vector3(0.2, 0.2, 0.1));
  const currentLook = useRef(new THREE.Vector3(0.2, 0.2, 0.1));

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const nodePos = focusNode ? NODE_POS[focusNode] : null;
    const goalLookX = nodePos ? THREE.MathUtils.clamp(nodePos[0] * 0.42, -2.4, 2.4) : 0.2;
    const goalLookZ = nodePos ? THREE.MathUtils.clamp(nodePos[2] * 0.42, -1.2, 1.2) : 0.1;
    const goalCamX = goalLookX;
    const goalCamZ = 9.5 + goalLookZ * 0.55;
    const goalZoom = nodePos ? defaultZoom * 1.14 : defaultZoom;

    targetLook.current.set(goalLookX, 0.2, goalLookZ);
    currentLook.current.x = THREE.MathUtils.damp(currentLook.current.x, targetLook.current.x, 5, dt);
    currentLook.current.y = THREE.MathUtils.damp(currentLook.current.y, targetLook.current.y, 5, dt);
    currentLook.current.z = THREE.MathUtils.damp(currentLook.current.z, targetLook.current.z, 5, dt);

    camera.position.x = THREE.MathUtils.damp(camera.position.x, goalCamX, 5, dt);
    camera.position.z = THREE.MathUtils.damp(camera.position.z, goalCamZ, 5, dt);
    if ("zoom" in camera) {
      const ortho = camera as THREE.OrthographicCamera;
      ortho.zoom = THREE.MathUtils.damp(ortho.zoom, goalZoom, 5, dt);
      ortho.updateProjectionMatrix();
    }
    camera.lookAt(currentLook.current);
  });

  return null;
}

function ArticulatedConciergeBot({
  mode,
  analyser,
  micActive,
  detectedLang,
  critAlertBed,
  replanStats,
  targetYaw,
  themeMode,
}: {
  mode: AgentMode;
  analyser: AnalyserNode | null;
  micActive: boolean;
  detectedLang?: string | null;
  critAlertBed?: string | null;
  replanStats?: { moved: number; total: number } | null;
  targetYaw: number;
  themeMode: ThemeMode;
}) {
  const lowerTorsoRef = useRef<THREE.Group>(null);
  const upperTorsoRef = useRef<THREE.Group>(null);
  const headGimbalRef = useRef<THREE.Group>(null);
  const leftUpperArmRef = useRef<THREE.Group>(null);
  const leftForearmRef = useRef<THREE.Group>(null);
  const rightUpperArmRef = useRef<THREE.Group>(null);
  const rightForearmRef = useRef<THREE.Group>(null);
  const spectrumBarsRef = useRef<(THREE.Mesh | null)[]>([]);

  const torsoYaw = useRef(0);
  const torsoVel = useRef(0);
  const headYaw = useRef(0);
  const headVel = useRef(0);
  const isDark = themeMode === "dark";

  const visorData = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 96;
    const ctx = canvas.getContext("2d");
    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    return { canvas, ctx, texture, lastDraw: 0 };
  }, []);

  const freqBins = useMemo(() => new Uint8Array(512), []);
  const smoothedBands = useMemo(() => new Float32Array(24), []);
  const modeHex = MODE_COLORS[mode].hex;

  const bandCentersHz = useMemo(() => {
    const minF = 100;
    const maxF = 4000;
    return Array.from({ length: 24 }, (_, i) =>
      minF * Math.pow(maxF / minF, i / 23)
    );
  }, []);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;

    const omega = 9.0;
    const desiredTorso = targetYaw * 0.35;
    const desiredHead = targetYaw * 0.65;

    const accelT =
      omega * omega * (desiredTorso - torsoYaw.current) -
      2 * omega * torsoVel.current;
    torsoVel.current += accelT * dt;
    torsoYaw.current += torsoVel.current * dt;

    const accelH =
      omega * omega * (desiredHead - headYaw.current) -
      2 * omega * headVel.current;
    headVel.current += accelH * dt;
    headYaw.current += headVel.current * dt;

    if (lowerTorsoRef.current) lowerTorsoRef.current.rotation.y = torsoYaw.current * 0.45;
    if (upperTorsoRef.current) upperTorsoRef.current.rotation.y = torsoYaw.current * 0.55;
    if (headGimbalRef.current) {
      headGimbalRef.current.rotation.y = headYaw.current;
      headGimbalRef.current.rotation.x =
        mode === "CAREBRIDGE_ALERT" ? -0.1 : Math.sin(t * 1.4) * 0.04;
    }

    const alertLift =
      mode === "CAREBRIDGE_ALERT"
        ? -0.42
        : mode === "REPLANNING_QUEUE"
          ? -0.22 + Math.sin(t * 3.5) * 0.08
          : mode === "KILL_AI_OFFLINE"
            ? 0.08
            : -0.08 + Math.sin(t * 1.2) * 0.03;

    if (leftUpperArmRef.current && leftForearmRef.current) {
      leftUpperArmRef.current.rotation.x = THREE.MathUtils.lerp(
        leftUpperArmRef.current.rotation.x,
        alertLift,
        0.12
      );
      leftForearmRef.current.rotation.x = THREE.MathUtils.lerp(
        leftForearmRef.current.rotation.x,
        -0.55,
        0.12
      );
    }
    if (rightUpperArmRef.current && rightForearmRef.current) {
      rightUpperArmRef.current.rotation.x = THREE.MathUtils.lerp(
        rightUpperArmRef.current.rotation.x,
        alertLift,
        0.12
      );
      rightForearmRef.current.rotation.x = THREE.MathUtils.lerp(
        rightForearmRef.current.rotation.x,
        -0.55,
        0.12
      );
    }

    if (analyser && micActive) {
      if (freqBins.length >= analyser.frequencyBinCount) {
        analyser.getByteFrequencyData(freqBins);
      }
      const sampleRate = analyser.context.sampleRate || 48000;
      const nyquist = sampleRate / 2;
      const binCount = analyser.frequencyBinCount;

      for (let i = 0; i < 24; i++) {
        const hz = bandCentersHz[i];
        const binIdx = Math.max(
          0,
          Math.min(binCount - 1, Math.round((hz / nyquist) * binCount))
        );
        const raw = freqBins[binIdx] / 255;
        const prev = smoothedBands[i];
        smoothedBands[i] =
          raw > prev ? prev + (raw - prev) * 0.65 : prev + (raw - prev) * 0.14;
      }
    } else {
      for (let i = 0; i < 24; i++) {
        smoothedBands[i] = smoothedBands[i] * 0.85;
      }
    }

    for (let i = 0; i < 24; i++) {
      const bar = spectrumBarsRef.current[i];
      if (!bar) continue;
      const amp = micActive ? smoothedBands[i] : 0.04;
      const h = Math.max(0.03, amp * 0.48);
      bar.scale.y = h;
      bar.position.y = -0.35 + h / 2;
    }

    if (t - visorData.lastDraw >= 1 / 30 && visorData.ctx) {
      visorData.lastDraw = t;
      const ctx = visorData.ctx;
      ctx.fillStyle = "#101D24";
      ctx.fillRect(0, 0, 256, 96);

      ctx.strokeStyle = modeHex;
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, 248, 88);

      ctx.fillStyle = "#F8FAFC";
      ctx.font = "bold 13px monospace";
      if (mode === "KILL_AI_OFFLINE") {
        ctx.fillStyle = "#FDE68A";
        ctx.fillText("Local mode · cloud AI off", 12, 24);
        if (critAlertBed) {
          ctx.fillStyle = "#FCA5A5";
          ctx.font = "bold 12px monospace";
          ctx.fillText(`CRIT: BED ${critAlertBed} ALERT`, 12, 42);
        }
      } else if (mode === "REPLANNING_QUEUE" && replanStats) {
        ctx.fillText(`REPLAN: ${replanStats.moved}/${replanStats.total}`, 12, 24);
      } else {
        const label = detectedLang
          ? `${mode.split("_")[0]} [${detectedLang}]`
          : mode.replace(/_/g, " ");
        ctx.fillText(label, 12, 24);
      }

      for (let i = 0; i < 24; i++) {
        const val = micActive
          ? Math.max(3, smoothedBands[i] * 44)
          : mode === "KILL_AI_OFFLINE"
            ? 4
            : 6 + Math.abs(Math.sin(t * 3 + i * 0.4)) * 12;
        ctx.fillStyle = modeHex;
        ctx.fillRect(14 + i * 9.5, 80 - val, 6, val);
      }

      visorData.texture.needsUpdate = true;
    }
  });

  return (
    <group position={[-0.2, 0.0, 2.3]}>
      <mesh position={[0, 0.12, 0]}>
        <cylinderGeometry args={[0.72, 0.85, 0.24, 28]} />
        <meshStandardMaterial
          color={isDark ? "#1B2128" : "#E2ECE9"}
          metalness={0.18}
          roughness={0.35}
        />
      </mesh>
      <mesh position={[0, 0.25, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.74, 0.035, 12, 48]} />
        <meshStandardMaterial color={modeHex} emissive={modeHex} emissiveIntensity={0.9} />
      </mesh>

      <group ref={lowerTorsoRef} position={[0, 0.56, 0]}>
        <mesh>
          <cylinderGeometry args={[0.42, 0.48, 0.58, 20]} />
          <meshStandardMaterial
            color={isDark ? "#151A1F" : "#EEF3F1"}
            metalness={0.12}
            roughness={0.32}
          />
        </mesh>

        <group ref={upperTorsoRef} position={[0, 0.56, 0]}>
          <mesh>
            <boxGeometry args={[0.96, 0.64, 0.54]} />
            <meshStandardMaterial
              color={isDark ? "#232B33" : "#FFFFFF"}
              metalness={0.08}
              roughness={0.26}
            />
          </mesh>

          <group ref={leftUpperArmRef} position={[-0.6, 0.2, 0]}>
            <mesh position={[0, -0.22, 0]}>
              <boxGeometry args={[0.16, 0.44, 0.18]} />
              <meshStandardMaterial color={isDark ? "#1B2128" : "#E2ECE9"} roughness={0.34} />
            </mesh>
            <group ref={leftForearmRef} position={[0, -0.46, 0]}>
              <mesh position={[0, -0.2, 0]}>
                <boxGeometry args={[0.13, 0.4, 0.15]} />
                <meshStandardMaterial color={isDark ? "#2B343D" : "#CBD5E1"} roughness={0.32} />
              </mesh>
            </group>
          </group>

          <group ref={rightUpperArmRef} position={[0.6, 0.2, 0]}>
            <mesh position={[0, -0.22, 0]}>
              <boxGeometry args={[0.16, 0.44, 0.18]} />
              <meshStandardMaterial color={isDark ? "#1B2128" : "#E2ECE9"} roughness={0.34} />
            </mesh>
            <group ref={rightForearmRef} position={[0, -0.46, 0]}>
              <mesh position={[0, -0.2, 0]}>
                <boxGeometry args={[0.13, 0.4, 0.15]} />
                <meshStandardMaterial color={isDark ? "#2B343D" : "#CBD5E1"} roughness={0.32} />
              </mesh>
            </group>
          </group>

          <group ref={headGimbalRef} position={[0, 0.52, 0]}>
            <mesh position={[0, -0.1, 0]}>
              <cylinderGeometry args={[0.15, 0.18, 0.2, 16]} />
              <meshStandardMaterial color={isDark ? "#3A4652" : "#94A3B8"} roughness={0.28} />
            </mesh>
            <mesh position={[0, 0.2, 0]}>
              <boxGeometry args={[0.78, 0.46, 0.48]} />
              <meshStandardMaterial color={isDark ? "#1B2128" : "#FFFFFF"} roughness={0.24} />
            </mesh>
            <mesh position={[0, 0.2, 0.245]}>
              <planeGeometry args={[0.68, 0.28]} />
              <meshBasicMaterial map={visorData.texture} />
            </mesh>
          </group>
        </group>
      </group>

      <group position={[0, 0.4, 0.92]}>
        {Array.from({ length: 24 }).map((_, i) => (
          <mesh
            key={i}
            ref={(el) => {
              spectrumBarsRef.current[i] = el;
            }}
            position={[-0.69 + i * 0.06, -0.32, 0]}
          >
            <boxGeometry args={[0.04, 1, 0.04]} />
            <meshBasicMaterial color={micActive ? modeHex : isDark ? "#2B343D" : "#CBD5E1"} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/** 3-Ring Sonar Bedside Beacon + Translucent Status Pillar */
function BedSonarBeacon({
  position,
  color,
  mode,
}: {
  position: [number, number, number];
  color: string;
  mode: "crit" | "info" | "ok";
}) {
  const ringRefs = useRef<(THREE.Mesh | null)[]>([]);
  const pillarRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const speed = mode === "crit" ? 1.15 : mode === "info" ? 0.65 : 0.9;
    ringRefs.current.forEach((ring, i) => {
      if (!ring) return;
      const phase = (t * speed + i * 0.333) % 1;
      const scale = 0.65 + phase * 1.45;
      ring.scale.set(scale, scale, 1);
      const mat = ring.material as THREE.MeshBasicMaterial;
      mat.opacity = (1 - phase) * (mode === "crit" ? 0.65 : 0.4);
    });

    if (pillarRef.current) {
      const pulse = mode === "crit" ? 0.5 + 0.5 * Math.sin(t * 5) : 0.55;
      pillarRef.current.position.y = 0.72 + Math.sin(t * 2.2) * 0.06;
      const mat = pillarRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.16 + pulse * 0.18;
    }
  });

  return (
    <group position={[position[0], 0.07, position[2]]}>
      {[0, 1, 2].map((idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            ringRefs.current[idx] = el;
          }}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[0.38, 0.45, 32]} />
          <meshBasicMaterial color={color} transparent opacity={0.45} side={THREE.DoubleSide} />
        </mesh>
      ))}
      <mesh ref={pillarRef} position={[0, 0.72, 0]}>
        <cylinderGeometry args={[0.24, 0.36, 1.15, 20, 1, true]} />
        <meshBasicMaterial color={color} transparent opacity={0.22} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** Room Activity Halo (rising chamfered outline wave + status pill) */
function RoomActivityHalo({
  position,
  color,
  size,
  pillText,
}: {
  position: [number, number, number];
  color: string;
  size: [number, number, number];
  pillText: string;
}) {
  const waveRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    if (!waveRef.current) return;
    const phase = (state.clock.elapsedTime * 0.9) % 1;
    waveRef.current.position.y = 0.05 + phase * 0.55;
    const s = 1 + phase * 0.22;
    waveRef.current.scale.set(s, 1, s);
    const mat = waveRef.current.material as THREE.MeshBasicMaterial;
    mat.opacity = (1 - phase) * 0.55;
  });

  return (
    <group position={position}>
      <mesh ref={waveRef}>
        <boxGeometry args={[size[0] + 0.14, 0.05, size[2] + 0.14]} />
        <meshBasicMaterial color={color} transparent opacity={0.45} wireframe />
      </mesh>
      <Html position={[0, size[1] / 2 + 0.62, 0]} center>
        <div
          className="pointer-events-none whitespace-nowrap rounded-full px-2 py-0.5 num text-[9px] font-semibold text-white shadow-sm"
          style={{ backgroundColor: color }}
        >
          {pillText}
        </div>
      </Html>
    </group>
  );
}

function TwinNode({
  id,
  label,
  flag,
  color,
  selected,
  themeMode,
  size = [1.05, 0.3, 0.95],
  onClick,
}: {
  id: string;
  label: string;
  flag?: string;
  color: string;
  selected: boolean;
  themeMode: ThemeMode;
  size?: [number, number, number];
  onClick?: (id: string) => void;
}) {
  const pos = NODE_POS[id] || [0, 0.2, 0];
  const isDark = themeMode === "dark";
  return (
    <group
      position={pos}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(id);
      }}
    >
      <mesh>
        <boxGeometry args={size} />
        <meshStandardMaterial
          color={
            selected
              ? isDark
                ? "#132C2D"
                : "#E6F4F3"
              : isDark
                ? "#1B2128"
                : "#FFFFFF"
          }
          roughness={0.36}
          metalness={0.08}
        />
      </mesh>
      <mesh position={[0, size[1] / 2 + 0.015, 0]}>
        <boxGeometry args={[size[0] * 0.96, 0.035, size[2] * 0.96]} />
        <meshBasicMaterial color={selected ? (isDark ? "#2DD4BF" : "#0E6B6B") : color} />
      </mesh>
      <Html position={[0, size[1] / 2 + 0.28, 0]} center>
        <button
          type="button"
          onClick={() => onClick?.(id)}
          className={`pointer-events-auto whitespace-nowrap rounded-full border px-2 py-0.5 num text-[10px] font-medium shadow-sm transition ${
            selected
              ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
              : "border-[var(--line)] bg-[var(--bg-1)]/95 text-[var(--text-1)] hover:border-[var(--brand)]"
          }`}
        >
          <span>{label}</span>
          {flag ? (
            <span className="ml-1 font-semibold" style={{ color }}>
              {flag}
            </span>
          ) : null}
        </button>
      </Html>
    </group>
  );
}

/** Curved 3D CubicBezierCurve3 Comet Packet Arc + Trail Particles + USB Down Scatter Ripple */
function CurvedCometPacket({
  spark,
  usbDown,
}: {
  spark: SparkEvent;
  usbDown: boolean;
}) {
  const headRef = useRef<THREE.Mesh>(null);
  const trailRefs = useRef<(THREE.Mesh | null)[]>([]);
  const scatterRef = useRef<THREE.Mesh>(null);

  const p0 = useMemo(
    () => new THREE.Vector3(...(NODE_POS[spark.from] || NODE_POS["Bed 102"])),
    [spark.from]
  );
  const p1 = useMemo(
    () => new THREE.Vector3(...(NODE_POS[spark.via] || NODE_POS.Gateway)),
    [spark.via]
  );
  const p2 = useMemo(
    () => new THREE.Vector3(...(NODE_POS[spark.to] || NODE_POS.Backend)),
    [spark.to]
  );

  const blockedAtGateway = usbDown && spark.to === "Backend";
  const curve = useMemo(() => {
    const start = new THREE.Vector3(p0.x, p0.y + 0.28, p0.z);
    const end = blockedAtGateway
      ? new THREE.Vector3(p1.x, p1.y + 0.28, p1.z)
      : new THREE.Vector3(p2.x, p2.y + 0.28, p2.z);
    const mid1 = new THREE.Vector3(
      THREE.MathUtils.lerp(start.x, p1.x, 0.55),
      Math.max(start.y, p1.y) + 1.55,
      THREE.MathUtils.lerp(start.z, p1.z, 0.55)
    );
    const mid2 = new THREE.Vector3(
      THREE.MathUtils.lerp(p1.x, end.x, 0.55),
      Math.max(p1.y, end.y) + 1.75,
      THREE.MathUtils.lerp(p1.z, end.z, 0.55)
    );
    return new THREE.CubicBezierCurve3(start, mid1, blockedAtGateway ? mid1 : mid2, end);
  }, [p0, p1, p2, blockedAtGateway]);

  const arcPoints = useMemo(
    () => curve.getPoints(36).map((v) => [v.x, v.y, v.z] as [number, number, number]),
    [curve]
  );

  const color = blockedAtGateway
    ? "#DC2626"
    : spark.severity === "CRIT"
      ? "#DC2626"
      : spark.severity === "WARN"
        ? "#D97706"
        : spark.severity === "OK"
          ? "#059669"
          : "#2563EB";

  useFrame((state) => {
    const u = (state.clock.elapsedTime * 0.95) % 1;
    if (headRef.current) {
      const pt = curve.getPointAt(u);
      headRef.current.position.copy(pt);
    }
    trailRefs.current.forEach((m, idx) => {
      if (!m) return;
      const tu = Math.max(0, u - (idx + 1) * 0.04);
      const pt = curve.getPointAt(tu);
      m.position.copy(pt);
      m.visible = u > (idx + 1) * 0.04;
    });

    if (scatterRef.current && blockedAtGateway) {
      const rp = (state.clock.elapsedTime * 1.4) % 1;
      const s = 0.7 + rp * 1.6;
      scatterRef.current.scale.set(s, s, 1);
      (scatterRef.current.material as THREE.MeshBasicMaterial).opacity =
        (1 - rp) * 0.75;
    }
  });

  return (
    <group>
      <Line points={arcPoints} color={color} lineWidth={2} />
      <mesh ref={headRef}>
        <sphereGeometry args={[0.14, 14, 14]} />
        <meshBasicMaterial color={color} />
      </mesh>
      {[0, 1, 2, 3, 4, 5].map((idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            trailRefs.current[idx] = el;
          }}
        >
          <sphereGeometry args={[0.11 - idx * 0.015, 10, 10]} />
          <meshBasicMaterial color={color} transparent opacity={0.7 - idx * 0.1} />
        </mesh>
      ))}
      {blockedAtGateway && (
        <mesh
          ref={scatterRef}
          position={[p1.x, 0.14, p1.z]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[0.45, 0.56, 32]} />
          <meshBasicMaterial color="#DC2626" transparent opacity={0.65} side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}

export default function SaathiAgentStage({
  snapshot,
  layout = "twin",
  selectedEntityKey,
  activeSpark,
  analyser,
  micActive,
  detectedLang,
  replanStats,
  themeMode = "light",
  onSelectNode,
}: SaathiAgentStageProps) {
  const [contextLost, setContextLost] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);
  const [stageVisible, setStageVisible] = useState(true);
  const [targetYaw, setTargetYaw] = useState(0);
  const [stageView, setStageView] = useState<"twin" | "mascot">("twin");
  const [focusNode, setFocusNode] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const isDark = themeMode === "dark";

  useEffect(() => {
    setFocusNode(selectedEntityKey || null);
  }, [selectedEntityKey]);

  useEffect(() => {
    const onVis = () => setStageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    const el = containerRef.current;
    let observer: IntersectionObserver | null = null;
    if (el && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries[0]) {
            setStageVisible(
              entries[0].isIntersecting && document.visibilityState === "visible"
            );
          }
        },
        { threshold: 0.05 }
      );
      observer.observe(el);
    }
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (activeSpark?.from.startsWith("Bed")) setTargetYaw(0.65);
    else if (activeSpark) setTargetYaw(-0.65);
    else setTargetYaw(0);
  }, [activeSpark]);

  const usbLink = snapshot.links.USB;
  const espLink = snapshot.links["ESP-NOW"];
  const effectiveMode = deriveAgentState(snapshot, micActive);
  const modeInfo = MODE_COLORS[effectiveMode];
  const critReq = snapshot.assistance_requests.find(
    (r) =>
      r.status === "ESCALATED" ||
      (r.status === "DELIVERED" && Boolean(r.clinical_warning))
  );

  const linkLineColor = (health: string) =>
    health === "DOWN"
      ? "#DC2626"
      : health === "DEGRADED"
        ? "#D97706"
        : isDark
          ? "#3A4652"
          : "#94A3B8";

  // Room activity halos
  const labReady = snapshot.lab_orders.some((l) => l.status === "REPORT_READY");
  const recentSnipe = snapshot.exceptions.some(
    (e) => e.kind === "WAITLIST_FILL" && e.status === "OPEN"
  );
  const activeEmergency = snapshot.emergency_cases?.find(
    (c) => c.status !== "RESOLVED"
  );
  const defaultZoom = layout === "twin" ? 39 : 46;

  if (contextLost) {
    return (
      <div className="flex h-[320px] flex-col justify-between rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-4">
        <div className="flex items-center justify-between">
          <span className="num text-xs font-semibold text-[var(--text-1)]">
            Spatial Twin · 2D Fallback (WebGL Paused)
          </span>
          <div className="flex items-center gap-2">
            <StatusBadge status={modeInfo.status} label={effectiveMode} />
            <button
              type="button"
              onClick={() => {
                setContextLost(false);
                setCanvasKey((k) => k + 1);
              }}
              className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 py-1 num text-[10px] font-semibold text-[var(--text-1)]"
            >
              Reload 3D Stage
            </button>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {["101", "102", "103", "104", "105", "106", "107", "108"].map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => onSelectNode?.(`Bed ${b}`)}
              className="rounded-lg border border-[var(--line)] bg-[var(--bg-0)] px-2 py-2 num text-xs font-medium text-[var(--text-1)] hover:border-[var(--brand)]"
            >
              Bed {b}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative h-[340px] w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg-0)]"
    >
      {/* Top Overlay: Mode Pill + Twin | Mascot Toggle + Reset View */}
      <div className="pointer-events-none absolute inset-x-3 top-2.5 z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <StatusBadge status={modeInfo.status} label={effectiveMode} />
          <span className="hidden rounded-full border border-[var(--line)] bg-[var(--bg-1)]/95 px-2 py-0.5 num text-[10px] font-medium text-[var(--text-2)] sm:inline">
            {micActive ? "Mic Live" : "No mic"}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          {stageView === "twin" && focusNode && (
            <button
              type="button"
              onClick={() => setFocusNode(null)}
              className="rounded-full border border-[var(--line)] bg-[var(--bg-1)]/95 px-2.5 py-0.5 num text-[10px] font-medium text-[var(--text-2)] hover:border-[var(--brand)] hover:text-[var(--text-1)]"
            >
              Reset View
            </button>
          )}
          <div className="inline-flex rounded-full border border-[var(--line)] bg-[var(--bg-2)] p-0.5">
            <button
              type="button"
              onClick={() => setStageView("twin")}
              className={`rounded-full px-2.5 py-0.5 num text-[10px] font-semibold transition ${
                stageView === "twin"
                  ? "bg-[var(--bg-1)] text-[var(--text-1)] shadow-sm"
                  : "text-[var(--text-2)]"
              }`}
            >
              Twin
            </button>
            <button
              type="button"
              onClick={() => setStageView("mascot")}
              className={`rounded-full px-2.5 py-0.5 num text-[10px] font-semibold transition ${
                stageView === "mascot"
                  ? "bg-[var(--bg-1)] text-[var(--text-1)] shadow-sm"
                  : "text-[var(--text-2)]"
              }`}
            >
              Mascot
            </button>
          </div>
        </div>
      </div>

      {stageView === "mascot" ? (
        <SaathiMascot3D
          mode="docked"
          agentMode={effectiveMode}
          audioLevel={micActive ? 0.35 : 0}
          themeMode={themeMode}
          className="h-full w-full"
        />
      ) : (
        <Canvas
          key={canvasKey}
          flat
          frameloop={stageVisible ? "always" : "never"}
          dpr={[1, 1.5]}
          gl={{ alpha: true, antialias: true }}
          onCreated={({ gl }) => {
            gl.setClearColor(0x000000, 0);
            const canvas = gl.domElement;
            canvas.addEventListener("webglcontextlost", (e) => {
              e.preventDefault();
              setContextLost(true);
            });
          }}
        >
          <OrthographicCamera
            makeDefault
            position={[0.2, 8.8, 9.6]}
            zoom={defaultZoom}
            near={0.1}
            far={100}
            onUpdate={(self) => self.lookAt(0.2, 0.2, 0.1)}
          />
          <CameraFocusRig focusNode={focusNode} defaultZoom={defaultZoom} />

          <ambientLight intensity={isDark ? 0.72 : 0.9} />
          <directionalLight position={[6, 10, 5]} intensity={1.0} color="#FFFFFF" />

          {/* Architectural CAD Floor Wings: OPD (Left) + Ward 2 (Right) */}
          <mesh position={[-3.6, 0, -0.3]}>
            <boxGeometry args={[5.8, 0.08, 5.2]} />
            <meshStandardMaterial color={isDark ? "#151A1F" : "#EEF3F1"} />
          </mesh>
          <mesh position={[4.1, 0, 0.3]}>
            <boxGeometry args={[5.6, 0.08, 5.8]} />
            <meshStandardMaterial color={isDark ? "#151A1F" : "#EEF3F1"} />
          </mesh>

          <TwinNode
            id="Reception"
            label={activeEmergency ? "ER / Reception" : "Reception"}
            flag={activeEmergency ? activeEmergency.er_bay.toUpperCase() : undefined}
            color={activeEmergency ? "#DC2626" : "#2563EB"}
            selected={selectedEntityKey === "Reception"}
            themeMode={themeMode}
            onClick={(id) => {
              setFocusNode(id);
              onSelectNode?.(id);
            }}
          />
          {activeEmergency && (
            <RoomActivityHalo
              position={NODE_POS.Reception}
              color="#DC2626"
              size={[1.15, 0.32, 1.0]}
              pillText={`${activeEmergency.er_bay.toUpperCase()} · ${activeEmergency.assigned_doctor_name.split(" ").slice(-1)[0].toUpperCase()} ASSIGNED`}
            />
          )}
          <TwinNode
            id="Waiting"
            label="Waiting"
            flag={`${snapshot.waitlist.filter((w) => w.status === "WAITING").length}`}
            color="#059669"
            selected={selectedEntityKey === "Waiting"}
            themeMode={themeMode}
            onClick={(id) => {
              setFocusNode(id);
              onSelectNode?.(id);
            }}
          />
          {recentSnipe && (
            <RoomActivityHalo
              position={NODE_POS.Waiting}
              color="#059669"
              size={[1.05, 0.3, 0.95]}
              pillText="Slot Backfilled"
            />
          )}

          {["Consult 1", "Consult 2", "Consult 3"].map((room) => {
            const doc = snapshot.doctors.find((d) => d.room_no === room);
            const delayed = doc?.status === "DELAYED";
            return (
              <React.Fragment key={room}>
                <TwinNode
                  id={room}
                  label={room}
                  flag={delayed ? `+${doc?.delay_mins}m` : undefined}
                  color={delayed ? "#D97706" : "#2563EB"}
                  selected={selectedEntityKey === room}
                  themeMode={themeMode}
                  onClick={(id) => {
                    setFocusNode(id);
                    onSelectNode?.(id);
                  }}
                />
                {delayed && (
                  <RoomActivityHalo
                    position={NODE_POS[room]}
                    color="#D97706"
                    size={[1.05, 0.3, 0.95]}
                    pillText={`EWMA +${doc?.delay_mins}m`}
                  />
                )}
              </React.Fragment>
            );
          })}

          <TwinNode
            id="Lab"
            label="Lab"
            flag={labReady ? "READY" : undefined}
            color={labReady ? "#059669" : "#2563EB"}
            selected={selectedEntityKey === "Lab"}
            themeMode={themeMode}
            onClick={(id) => {
              setFocusNode(id);
              onSelectNode?.(id);
            }}
          />
          {labReady && (
            <RoomActivityHalo
              position={NODE_POS.Lab}
              color="#2563EB"
              size={[1.05, 0.3, 0.95]}
              pillText="+5m Fast-Track"
            />
          )}

          <TwinNode
            id="Backend"
            label="SAATHI Core"
            flag={snapshot.cloud_ai_enabled ? "AI ON" : "LOCAL"}
            color={snapshot.cloud_ai_enabled ? "#0E6B6B" : "#DC2626"}
            selected={selectedEntityKey === "Backend"}
            themeMode={themeMode}
            size={[1.45, 0.34, 1.0]}
            onClick={(id) => {
              setFocusNode(id);
              onSelectNode?.(id);
            }}
          />

          <TwinNode
            id="Gateway"
            label="Nurse Stn + GW"
            flag={usbLink !== "UP" ? usbLink : undefined}
            color={
              usbLink === "DOWN"
                ? "#DC2626"
                : usbLink === "DEGRADED"
                  ? "#D97706"
                  : "#0E6B6B"
            }
            selected={selectedEntityKey === "Gateway"}
            themeMode={themeMode}
            size={[1.6, 0.34, 0.95]}
            onClick={(id) => {
              setFocusNode(id);
              onSelectNode?.(id);
            }}
          />

          {["101", "102", "103", "104", "105", "106", "107", "108"].map((bedId) => {
            const pat = snapshot.patients.find((p) => p.bed_id === bedId);
            const activeReq = snapshot.assistance_requests.find(
              (r) => r.bed_id === bedId && r.status !== "RESOLVED"
            );
            const nodeKey = `Bed ${bedId}`;
            const isCrit =
              activeReq?.status === "ESCALATED" ||
              activeReq?.clinical_warning === "FASTING_RESTRICTION_ACTIVE" ||
              activeReq?.status === "DELIVERED";
            const isAcked = activeReq?.status === "ACKNOWLEDGED";
            const color = isCrit
              ? "#DC2626"
              : isAcked
                ? "#2563EB"
                : pat?.fasting_restriction
                  ? "#D97706"
                  : "#059669";
            const flag = activeReq
              ? activeReq.routed_reason === "NURSE NPO"
                ? "NPO"
                : activeReq.status.slice(0, 3)
              : pat?.fasting_restriction
                ? "NPO"
                : undefined;

            return (
              <React.Fragment key={bedId}>
                <TwinNode
                  id={nodeKey}
                  label={`B${bedId}`}
                  flag={flag}
                  color={color}
                  selected={selectedEntityKey === nodeKey}
                  themeMode={themeMode}
                  size={[0.98, 0.26, 0.9]}
                  onClick={(id) => {
                    setFocusNode(id);
                    onSelectNode?.(id);
                  }}
                />
                {activeReq && (
                  <BedSonarBeacon
                    position={NODE_POS[nodeKey]}
                    color={isCrit ? "#DC2626" : "#2563EB"}
                    mode={isCrit ? "crit" : "info"}
                  />
                )}
              </React.Fragment>
            );
          })}

          <Line
            points={[
              [NODE_POS.Gateway[0], 0.22, NODE_POS.Gateway[2]],
              [NODE_POS.Backend[0], 0.22, NODE_POS.Backend[2]],
            ]}
            color={linkLineColor(usbLink)}
            lineWidth={usbLink === "UP" ? 1.5 : 2.5}
            dashed={usbLink === "DEGRADED"}
            dashSize={0.22}
            gapSize={0.14}
          />
          <Line
            points={[
              [NODE_POS["Bed 102"][0], 0.22, NODE_POS["Bed 102"][2]],
              [NODE_POS.Gateway[0], 0.22, NODE_POS.Gateway[2]],
            ]}
            color={linkLineColor(espLink)}
            lineWidth={espLink === "UP" ? 1.2 : 2.2}
            dashed={espLink === "DEGRADED"}
            dashSize={0.2}
            gapSize={0.12}
          />

          <ArticulatedConciergeBot
            mode={effectiveMode}
            analyser={analyser}
            micActive={micActive}
            detectedLang={detectedLang}
            critAlertBed={critReq?.bed_id || null}
            replanStats={replanStats}
            targetYaw={targetYaw}
            themeMode={themeMode}
          />

          {activeSpark && (
            <CurvedCometPacket
              spark={activeSpark}
              usbDown={usbLink === "DOWN"}
            />
          )}
        </Canvas>
      )}
    </div>
  );
}
