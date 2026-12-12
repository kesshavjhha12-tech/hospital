"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";
import type { ThemeMode } from "@/lib/theme-context";
import type { AgentMode } from "@/types/saathi";

export interface SaathiMascot3DProps {
  mode?: "scroll" | "docked";
  scrollProgress?: number;
  agentMode?: AgentMode;
  audioLevel?: number;
  themeMode?: ThemeMode;
  className?: string;
}

const HALO_TEAL = new THREE.Color("#0E6B6B");
const HALO_TEAL_DARK = new THREE.Color("#2DD4BF");
const HALO_BLUE = new THREE.Color("#2563EB");
const HALO_EMERALD = new THREE.Color("#059669");
const HALO_AMBER = new THREE.Color("#D97706");
const HALO_CORAL = new THREE.Color("#DC2626");

function buildDomeProfile(): THREE.Vector2[] {
  return [
    new THREE.Vector2(0.0, -0.52),
    new THREE.Vector2(0.44, -0.52),
    new THREE.Vector2(0.64, -0.45),
    new THREE.Vector2(0.76, -0.28),
    new THREE.Vector2(0.81, -0.04),
    new THREE.Vector2(0.79, 0.25),
    new THREE.Vector2(0.69, 0.52),
    new THREE.Vector2(0.5, 0.72),
    new THREE.Vector2(0.24, 0.83),
    new THREE.Vector2(0.0, 0.85),
  ];
}

function buildContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
    grad.addColorStop(0, "rgba(16, 29, 36, 0.24)");
    grad.addColorStop(0.55, "rgba(16, 29, 36, 0.08)");
    grad.addColorStop(1, "rgba(16, 29, 36, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function MascotRig({
  mode,
  scrollProgress,
  agentMode,
  audioLevel,
  themeMode,
  reducedMotion,
}: {
  mode: "scroll" | "docked";
  scrollProgress: number;
  agentMode: AgentMode;
  audioLevel: number;
  themeMode: ThemeMode;
  reducedMotion: boolean;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const headGroupRef = useRef<THREE.Group>(null);
  const leftFootRef = useRef<THREE.Mesh>(null);
  const rightFootRef = useRef<THREE.Mesh>(null);
  const leftEarRef = useRef<THREE.Mesh>(null);
  const rightEarRef = useRef<THREE.Mesh>(null);
  const leftEyeRef = useRef<THREE.Mesh>(null);
  const rightEyeRef = useRef<THREE.Mesh>(null);
  const haloMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const audioWave1Ref = useRef<THREE.Mesh>(null);
  const audioWave2Ref = useRef<THREE.Mesh>(null);
  const shadowRef = useRef<THREE.Mesh>(null);

  const accentRingRef = useRef<THREE.Mesh>(null);
  const accentPillRef = useRef<THREE.Mesh>(null);
  const accentSphereRef = useRef<THREE.Mesh>(null);
  const accentPuckRef = useRef<THREE.Mesh>(null);

  const hoveredRef = useRef(false);
  const hopImpulseRef = useRef(0);
  const hopVelRef = useRef(0);

  const domeGeo = useMemo(() => new THREE.LatheGeometry(buildDomeProfile(), 48), []);
  const shadowTexture = useMemo(() => buildContactShadowTexture(), []);
  const targetHaloColor = useMemo(() => new THREE.Color("#0E6B6B"), []);
  const currentHaloColor = useMemo(() => new THREE.Color("#0E6B6B"), []);

  const blinkState = useRef({ nextAt: 2.5, blinkingUntil: 0 });
  const smoothScroll = useRef(0);
  const isDark = themeMode === "dark";

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;

    smoothScroll.current = reducedMotion
      ? scrollProgress
      : THREE.MathUtils.damp(smoothScroll.current, scrollProgress, 6, dt);
    const p = smoothScroll.current;

    let targetX = 0;
    let targetY = 0.05;
    let targetRotY = 0;
    let targetScale = mode === "docked" ? 0.94 : 1.06;
    let leftEarTilt = 0.14;
    let rightEarTilt = -0.14;
    let queueBlend = 0;

    if (mode === "scroll") {
      if (p < 0.25) {
        const k = p / 0.25;
        targetX = THREE.MathUtils.lerp(0, 0.1, k * 0.2);
        targetScale = 1.08;
        targetRotY = 0;
        targetHaloColor
          .copy(isDark ? HALO_TEAL_DARK : HALO_TEAL)
          .lerp(HALO_EMERALD, 0.35);
      } else if (p < 0.5) {
        const k = THREE.MathUtils.smoothstep((p - 0.25) / 0.25, 0, 1);
        targetX = THREE.MathUtils.lerp(0, 1.7, k);
        targetRotY = THREE.MathUtils.lerp(0, -0.35, k);
        targetScale = THREE.MathUtils.lerp(1.08, 0.98, k);
        leftEarTilt = 0.04;
        rightEarTilt = -0.04;
        queueBlend = k;
        targetHaloColor.copy(HALO_BLUE);
      } else if (p < 0.75) {
        const k = THREE.MathUtils.smoothstep((p - 0.5) / 0.25, 0, 1);
        targetX = THREE.MathUtils.lerp(1.7, -1.7, k);
        targetRotY = THREE.MathUtils.lerp(-0.35, 0.35, k);
        targetScale = 0.98;
        rightEarTilt = -0.42;
        leftEarTilt = 0.12;
        queueBlend = 1 - k;
        const pulse = 0.5 + 0.5 * Math.sin(t * 4.2);
        targetHaloColor.copy(HALO_AMBER).lerp(HALO_CORAL, pulse * 0.65);
      } else {
        const k = THREE.MathUtils.smoothstep((p - 0.75) / 0.25, 0, 1);
        targetX = THREE.MathUtils.lerp(-1.7, 0, k);
        targetY = THREE.MathUtils.lerp(0.05, 0.24, k);
        targetRotY = THREE.MathUtils.lerp(0.35, 0, k);
        targetScale = THREE.MathUtils.lerp(0.98, 1.06, k);
        targetHaloColor.copy(HALO_EMERALD);
      }
    } else {
      if (agentMode === "KILL_AI_OFFLINE") {
        targetHaloColor.copy(HALO_CORAL);
      } else if (agentMode === "CAREBRIDGE_ALERT") {
        const pulse = 0.5 + 0.5 * Math.sin(t * 5);
        targetHaloColor.copy(HALO_AMBER).lerp(HALO_CORAL, pulse * 0.7);
        rightEarTilt = -0.4;
      } else if (agentMode === "LISTENING_MULTILINGUAL") {
        targetHaloColor.copy(HALO_EMERALD);
        targetScale = 0.94 + audioLevel * 0.12;
      } else if (agentMode === "REPLANNING_QUEUE") {
        targetHaloColor.copy(HALO_AMBER);
        queueBlend = 1;
      } else {
        targetHaloColor.copy(isDark ? HALO_TEAL_DARK : HALO_TEAL);
      }
    }

    // Spring-damped click hop impulse
    const springK = 140;
    const springD = 14;
    const hopAccel = -springK * hopImpulseRef.current - springD * hopVelRef.current;
    hopVelRef.current += hopAccel * dt;
    hopImpulseRef.current += hopVelRef.current * dt;

    const floatY = reducedMotion ? 0 : Math.sin(t * 1.65) * 0.08;
    const hoverLeanX = hoveredRef.current && !reducedMotion ? 0.12 : 0;

    if (rootRef.current) {
      rootRef.current.position.x = THREE.MathUtils.damp(
        rootRef.current.position.x,
        targetX,
        6,
        dt
      );
      rootRef.current.position.y = THREE.MathUtils.damp(
        rootRef.current.position.y,
        targetY + floatY + hopImpulseRef.current,
        10,
        dt
      );
      rootRef.current.rotation.y = THREE.MathUtils.damp(
        rootRef.current.rotation.y,
        targetRotY,
        6,
        dt
      );
      rootRef.current.rotation.x = THREE.MathUtils.damp(
        rootRef.current.rotation.x,
        hoverLeanX,
        7,
        dt
      );
      const s = THREE.MathUtils.damp(rootRef.current.scale.x, targetScale, 8, dt);
      rootRef.current.scale.set(s, s, s);
    }

    if (shadowRef.current) {
      shadowRef.current.position.x = rootRef.current?.position.x ?? 0;
      const shadowScale = Math.max(0.65, 1 - (floatY + hopImpulseRef.current) * 0.35);
      shadowRef.current.scale.set(shadowScale, shadowScale, 1);
    }

    // Spring-damped pointer gaze tracking
    if (headGroupRef.current && !reducedMotion) {
      const lookY = THREE.MathUtils.clamp(state.pointer.x * 0.36, -0.36, 0.36);
      const lookX = THREE.MathUtils.clamp(-state.pointer.y * 0.22, -0.22, 0.22);
      headGroupRef.current.rotation.y = THREE.MathUtils.damp(
        headGroupRef.current.rotation.y,
        lookY,
        8,
        dt
      );
      headGroupRef.current.rotation.x = THREE.MathUtils.damp(
        headGroupRef.current.rotation.x,
        lookX,
        8,
        dt
      );
    }

    // Detached hovering pod feet with 120ms phase lag behind dome float
    const footHoverL = reducedMotion ? 0 : Math.sin((t - 0.12) * 1.65) * 0.055;
    const footHoverR = reducedMotion ? 0 : Math.sin((t - 0.24) * 1.65) * 0.055;
    if (leftFootRef.current) {
      leftFootRef.current.position.y = THREE.MathUtils.damp(
        leftFootRef.current.position.y,
        -0.78 + footHoverL,
        8,
        dt
      );
    }
    if (rightFootRef.current) {
      rightFootRef.current.position.y = THREE.MathUtils.damp(
        rightFootRef.current.position.y,
        -0.78 + footHoverR,
        8,
        dt
      );
    }

    // Expressive independent ear fins
    if (leftEarRef.current) {
      leftEarRef.current.rotation.z = THREE.MathUtils.damp(
        leftEarRef.current.rotation.z,
        leftEarTilt + (hoveredRef.current ? 0.08 : 0),
        7,
        dt
      );
    }
    if (rightEarRef.current) {
      rightEarRef.current.rotation.z = THREE.MathUtils.damp(
        rightEarRef.current.rotation.z,
        rightEarTilt - (hoveredRef.current ? 0.08 : 0),
        7,
        dt
      );
    }

    // Natural randomized blinking (every 3-5s) + voice eye pulse
    if (t >= blinkState.current.nextAt) {
      blinkState.current.blinkingUntil = t + 0.14;
      blinkState.current.nextAt = t + 3.0 + Math.random() * 2.0;
    }
    const isBlinking = !reducedMotion && t < blinkState.current.blinkingUntil;
    const voiceEyeScale =
      (mode === "scroll" && p >= 0.75) || agentMode === "LISTENING_MULTILINGUAL"
        ? 1 + (audioLevel > 0.05 ? audioLevel * 0.22 : Math.sin(t * 4) * 0.06)
        : 1;
    const eyeScaleY = isBlinking ? 0.08 : voiceEyeScale;
    if (leftEyeRef.current && rightEyeRef.current) {
      leftEyeRef.current.scale.y = THREE.MathUtils.damp(
        leftEyeRef.current.scale.y,
        eyeScaleY,
        22,
        dt
      );
      rightEyeRef.current.scale.y = THREE.MathUtils.damp(
        rightEyeRef.current.scale.y,
        eyeScaleY,
        22,
        dt
      );
    }

    // Smooth halo color shift + audio-reactive halo wave rings
    currentHaloColor.lerp(targetHaloColor, Math.min(1, dt * 6));
    if (haloMatRef.current) {
      haloMatRef.current.color.copy(currentHaloColor);
      haloMatRef.current.emissive.copy(currentHaloColor);
      haloMatRef.current.emissiveIntensity =
        agentMode === "LISTENING_MULTILINGUAL" ? 0.95 + audioLevel * 0.85 : 0.75;
    }

    const waveDrive =
      agentMode === "LISTENING_MULTILINGUAL"
        ? Math.max(0.15, audioLevel)
        : agentMode === "CAREBRIDGE_ALERT"
          ? 0.38
          : 0;
    [audioWave1Ref.current, audioWave2Ref.current].forEach((ring, idx) => {
      if (!ring) return;
      if (waveDrive <= 0.02 || reducedMotion) {
        ring.visible = false;
        return;
      }
      ring.visible = true;
      const phase = ((t * 1.1 + idx * 0.5) % 1);
      const s = 1 + phase * (0.45 + waveDrive * 0.6);
      ring.scale.set(s, s, 1);
      const mat = ring.material as THREE.MeshBasicMaterial;
      mat.color.copy(currentHaloColor);
      mat.opacity = (1 - phase) * 0.45;
    });

    // Studio accent shapes
    const orbitR = 1.65;
    const accents: [React.RefObject<THREE.Mesh>, number, number, number][] = [
      [accentRingRef, 0, 0.35, -0.9],
      [accentPillRef, Math.PI * 0.55, -0.15, -0.3],
      [accentSphereRef, Math.PI * 1.15, 0.48, 0.3],
      [accentPuckRef, Math.PI * 1.65, -0.25, 0.9],
    ];
    for (const [ref, phase, yBase, queueX] of accents) {
      if (!ref.current) continue;
      const orbX = Math.cos(t * 0.45 + phase) * orbitR;
      const orbZ = Math.sin(t * 0.45 + phase) * 0.75 - 0.25;
      const orbY = yBase + Math.sin(t * 0.9 + phase) * 0.1;

      const tx = THREE.MathUtils.lerp(orbX, queueX, queueBlend);
      const ty = THREE.MathUtils.lerp(orbY, -0.32, queueBlend);
      const tz = THREE.MathUtils.lerp(orbZ, 0.95, queueBlend);

      ref.current.position.x = THREE.MathUtils.damp(ref.current.position.x, tx, 5, dt);
      ref.current.position.y = THREE.MathUtils.damp(ref.current.position.y, ty, 5, dt);
      ref.current.position.z = THREE.MathUtils.damp(ref.current.position.z, tz, 5, dt);
      if (!reducedMotion) {
        ref.current.rotation.y += dt * 0.45;
      }
    }
  });

  return (
    <>
      <mesh
        ref={shadowRef}
        position={[0, -1.16, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <circleGeometry args={[1.05, 32]} />
        <meshBasicMaterial
          map={shadowTexture}
          transparent
          opacity={isDark ? 0.45 : 0.9}
          depthWrite={false}
        />
      </mesh>

      <group
        ref={rootRef}
        onPointerOver={() => {
          hoveredRef.current = true;
        }}
        onPointerOut={() => {
          hoveredRef.current = false;
        }}
        onClick={(e) => {
          e.stopPropagation();
          hopVelRef.current = 2.4;
        }}
      >
        <group ref={headGroupRef}>
          <mesh geometry={domeGeo} castShadow receiveShadow>
            <meshPhysicalMaterial
              color={isDark ? "#E8EEF5" : "#F8FAFC"}
              roughness={isDark ? 0.2 : 0.16}
              metalness={0.04}
              clearcoat={1.0}
              clearcoatRoughness={0.08}
              sheen={0.4}
              sheenColor={isDark ? "#2DD4BF" : "#B8DFDC"}
            />
          </mesh>

          <mesh position={[0, 0.14, 0.72]}>
            <boxGeometry args={[0.72, 0.3, 0.16]} />
            <meshPhysicalMaterial
              color={isDark ? "#10151C" : "#1E293B"}
              roughness={0.16}
              metalness={0.15}
              clearcoat={1.0}
            />
          </mesh>

          <mesh ref={leftEyeRef} position={[-0.17, 0.14, 0.8]}>
            <capsuleGeometry args={[0.055, 0.11, 8, 16]} />
            <meshPhysicalMaterial
              color="#0F172A"
              emissive={isDark ? "#2DD4BF" : "#0E6B6B"}
              emissiveIntensity={isDark ? 0.4 : 0.28}
              roughness={0.05}
              clearcoat={1.0}
            />
          </mesh>
          <mesh ref={rightEyeRef} position={[0.17, 0.14, 0.8]}>
            <capsuleGeometry args={[0.055, 0.11, 8, 16]} />
            <meshPhysicalMaterial
              color="#0F172A"
              emissive={isDark ? "#2DD4BF" : "#0E6B6B"}
              emissiveIntensity={isDark ? 0.4 : 0.28}
              roughness={0.05}
              clearcoat={1.0}
            />
          </mesh>

          <mesh ref={leftEarRef} position={[-0.56, 0.72, 0]} rotation={[0, 0, 0.14]}>
            <capsuleGeometry args={[0.065, 0.24, 8, 16]} />
            <meshPhysicalMaterial
              color={isDark ? "#DCE5F0" : "#E6F4F3"}
              roughness={0.18}
              clearcoat={1.0}
            />
          </mesh>
          <mesh ref={rightEarRef} position={[0.56, 0.72, 0]} rotation={[0, 0, -0.14]}>
            <capsuleGeometry args={[0.065, 0.24, 8, 16]} />
            <meshPhysicalMaterial
              color={isDark ? "#DCE5F0" : "#E6F4F3"}
              roughness={0.18}
              clearcoat={1.0}
            />
          </mesh>

          <mesh position={[0, -0.54, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.56, 0.032, 16, 64]} />
            <meshStandardMaterial
              ref={haloMatRef}
              color={isDark ? "#2DD4BF" : "#0E6B6B"}
              emissive={isDark ? "#2DD4BF" : "#0E6B6B"}
              emissiveIntensity={0.75}
            />
          </mesh>

          {/* Expanding live 24-band mic audio halo waves */}
          <mesh ref={audioWave1Ref} position={[0, -0.54, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.62, 0.67, 48]} />
            <meshBasicMaterial transparent opacity={0.35} side={THREE.DoubleSide} />
          </mesh>
          <mesh ref={audioWave2Ref} position={[0, -0.54, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.62, 0.67, 48]} />
            <meshBasicMaterial transparent opacity={0.35} side={THREE.DoubleSide} />
          </mesh>
        </group>

        <mesh
          ref={leftFootRef}
          position={[-0.26, -0.78, 0.04]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <capsuleGeometry args={[0.11, 0.18, 8, 16]} />
          <meshPhysicalMaterial
            color={isDark ? "#CBD5E1" : "#E2ECE9"}
            roughness={0.2}
            clearcoat={0.9}
          />
        </mesh>
        <mesh
          ref={rightFootRef}
          position={[0.26, -0.78, 0.04]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <capsuleGeometry args={[0.11, 0.18, 8, 16]} />
          <meshPhysicalMaterial
            color={isDark ? "#CBD5E1" : "#E2ECE9"}
            roughness={0.2}
            clearcoat={0.9}
          />
        </mesh>

        <mesh ref={accentRingRef} position={[1.5, 0.35, -0.2]}>
          <torusGeometry args={[0.18, 0.045, 16, 40]} />
          <meshPhysicalMaterial
            color={isDark ? "#2DD4BF" : "#0E6B6B"}
            roughness={0.18}
            clearcoat={1.0}
          />
        </mesh>
        <mesh ref={accentPillRef} position={[-1.4, -0.15, -0.3]} rotation={[0.4, 0.2, 0.7]}>
          <capsuleGeometry args={[0.075, 0.18, 8, 16]} />
          <meshPhysicalMaterial color="#FFFFFF" roughness={0.22} clearcoat={0.8} />
        </mesh>
        <mesh ref={accentSphereRef} position={[-1.2, 0.48, 0.2]}>
          <sphereGeometry args={[0.11, 24, 24]} />
          <meshPhysicalMaterial color="#059669" roughness={0.2} clearcoat={0.9} />
        </mesh>
        <mesh ref={accentPuckRef} position={[1.2, -0.25, 0.2]}>
          <cylinderGeometry args={[0.12, 0.12, 0.06, 24]} />
          <meshPhysicalMaterial color="#2563EB" roughness={0.2} clearcoat={0.9} />
        </mesh>
      </group>
    </>
  );
}

export default function SaathiMascot3D({
  mode = "scroll",
  scrollProgress = 0,
  agentMode = "IDLE",
  audioLevel = 0,
  themeMode = "light",
  className = "h-full w-full",
}: SaathiMascot3DProps) {
  const [contextLost, setContextLost] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const isDark = themeMode === "dark";

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  if (contextLost) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-4 text-center ${className}`}
      >
        <div className="h-14 w-14 rounded-full border-2 border-[var(--brand)] bg-[var(--brand-soft)]" />
        <div className="num text-xs text-[var(--text-2)]">
          SAATHI 3D Studio Viewport Paused
        </div>
        <button
          type="button"
          onClick={() => {
            setContextLost(false);
            setCanvasKey((k) => k + 1);
          }}
          className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-3 py-1 num text-[11px] font-medium text-[var(--text-1)] hover:bg-[var(--bg-2)]"
        >
          Reload 3D Mascot
        </button>
      </div>
    );
  }

  return (
    <div className={className}>
      <Canvas
        key={canvasKey}
        dpr={[1, 1.75]}
        gl={{ alpha: true, antialias: true }}
        camera={{ position: [0, 0.35, 5.2], fov: 36 }}
        onCreated={({ gl }) => {
          gl.setClearColor(0x000000, 0);
          gl.domElement.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            setContextLost(true);
          });
        }}
      >
        <ambientLight intensity={isDark ? 0.55 : 0.78} />
        <directionalLight position={[4, 7, 5]} intensity={isDark ? 1.05 : 1.15} color="#FFFFFF" />
        <directionalLight
          position={[-4, 2, 3]}
          intensity={0.45}
          color={isDark ? "#2DD4BF" : "#E6F4F3"}
        />

        {/* Offline procedural studio Lightformers (zero external HDR CDN) */}
        <Environment resolution={256} frames={1}>
          <Lightformer
            form="rect"
            intensity={isDark ? 2.1 : 2.6}
            color="#FFFFFF"
            position={[0, 6, 2]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[10, 4, 1]}
          />
          <Lightformer
            form="rect"
            intensity={1.4}
            color={isDark ? "#FFEAD5" : "#FFFBEB"}
            position={[-5, 2, 3]}
            rotation={[0, Math.PI / 2, 0]}
            scale={[4, 6, 1]}
          />
          <Lightformer
            form="rect"
            intensity={1.1}
            color={isDark ? "#2DD4BF" : "#B8DFDC"}
            position={[5, -1, 3]}
            rotation={[0, -Math.PI / 2.5, 0]}
            scale={[6, 4, 1]}
          />
        </Environment>

        {mode === "scroll" && (
          <gridHelper
            args={
              isDark
                ? [24, 24, "#2B343D", "#1B2128"]
                : [24, 24, "#CBD5E1", "#E2E8F0"]
            }
            position={[0, -1.25, 0]}
          />
        )}

        <MascotRig
          mode={mode}
          scrollProgress={scrollProgress}
          agentMode={agentMode}
          audioLevel={audioLevel}
          themeMode={themeMode}
          reducedMotion={reducedMotion}
        />
      </Canvas>
    </div>
  );
}
