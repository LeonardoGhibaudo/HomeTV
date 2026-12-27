export type UiSoundKind =
  | "focus"
  | "select"
  | "back"
  | "launch"
  | "startup"
  | "alert";

let audioCtx: AudioContext | null = null;
let soundsEnabled = true;
let soundVolume = 0.45;
let lastFocusAt = 0;

export function configureUiSounds(enabled: boolean, volumePercent: number): void {
  soundsEnabled = enabled;
  soundVolume = Math.max(0, Math.min(1, volumePercent / 100));
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Zero-asset Web Audio API synthesizer inspired by Apple tvOS subtle acoustic feedback.
 * Consumes 0 KB when disabled and never allocates audio buffers.
 */
export function playUiSound(kind: UiSoundKind): void {
  if (!soundsEnabled || soundVolume <= 0.01) return;

  const nowMs = performance.now();
  if (kind === "focus") {
    if (nowMs - lastFocusAt < 45) return;
    lastFocusAt = nowMs;
  }

  const ctx = getAudioContext();
  if (!ctx) return;

  const t = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(soundVolume * 0.22, t);
  master.connect(ctx.destination);

  const tone = (
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    startOffset: number,
    duration: number,
    peakGain: number
  ) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, t + startOffset);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(40, endFreq),
        t + startOffset + duration
      );
    }
    gain.gain.setValueAtTime(0.0001, t + startOffset);
    gain.gain.linearRampToValueAtTime(peakGain, t + startOffset + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + startOffset + duration);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t + startOffset);
    osc.stop(t + startOffset + duration + 0.01);
  };

  switch (kind) {
    case "focus":
      // Soft wooden/glass tvOS focus tick
      tone("sine", 540, 420, 0, 0.032, 0.38);
      break;
    case "select":
      // Crisp double-harmonic confirmation
      tone("triangle", 660, 880, 0, 0.055, 0.55);
      tone("sine", 1320, 1180, 0.015, 0.06, 0.22);
      break;
    case "back":
      // Gentle downward dismissal tap
      tone("sine", 460, 290, 0, 0.055, 0.45);
      break;
    case "launch":
      // Warm ascending chord
      tone("sine", 440, 554.37, 0, 0.14, 0.45);
      tone("triangle", 659.25, 880, 0.04, 0.18, 0.35);
      break;
    case "startup":
      // Subtle airy crystalline chord
      tone("sine", 392, 392, 0, 0.35, 0.25);
      tone("sine", 587.33, 587.33, 0.08, 0.38, 0.22);
      tone("sine", 783.99, 783.99, 0.16, 0.42, 0.18);
      break;
    case "alert":
      // Discreet two-tone notice
      tone("sine", 587.33, 587.33, 0, 0.08, 0.4);
      tone("sine", 783.99, 783.99, 0.09, 0.1, 0.38);
      break;
  }
}
