let sharedAudioCtx: AudioContext | null = null;

export function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!sharedAudioCtx) {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (AudioCtor) {
      sharedAudioCtx = new AudioCtor();
    }
  }
  if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/** Two-tone low-fatigue clinical CRIT chime (880 Hz -> 660 Hz, 90ms each) via Web Audio API */
export function playCritChime(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const tones = [
    { freq: 880, start: 0, dur: 0.09 },
    { freq: 660, start: 0.11, dur: 0.09 },
  ];

  for (const tone of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(tone.freq, now + tone.start);

    gain.gain.setValueAtTime(0.001, now + tone.start);
    gain.gain.exponentialRampToValueAtTime(0.06, now + tone.start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + tone.start + tone.dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + tone.start);
    osc.stop(now + tone.start + tone.dur + 0.01);
  }
}
