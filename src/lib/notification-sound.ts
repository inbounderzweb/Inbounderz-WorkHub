"use client";

/**
 * Notification chime, synthesised with the Web Audio API (no audio file to download or license).
 * A short, bright two-note glass/bell chime: soft attack, natural decay and a light airy echo.
 *
 * Browsers block audio until the user interacts with the page, so `unlockNotificationSound()` is called
 * on the first click/key press; until then `playNotificationSound()` quietly does nothing.
 */

type Ctx = AudioContext;
let ctx: Ctx | null = null;

function getCtx(): Ctx | null {
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  return ctx;
}

/** Call from a user gesture (click / key press) so later chimes are allowed to play. */
export function unlockNotificationSound(): void {
  const c = getCtx();
  if (c?.state === "suspended") void c.resume().catch(() => {});
}

/** One bell-like note: a fundamental plus a few partials, the higher ones fading faster. */
function bell(c: Ctx, out: AudioNode, freq: number, start: number, duration: number, level: number) {
  const partials: [ratio: number, amp: number][] = [
    [1, 1],
    [2, 0.32],
    [3.01, 0.1],
    [4.18, 0.045],
  ];
  for (const [ratio, amp] of partials) {
    const osc = c.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq * ratio, start);
    const g = c.createGain();
    const end = start + duration / Math.pow(ratio, 0.6);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(level * amp, start + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(g).connect(out);
    osc.start(start);
    osc.stop(end + 0.05);
  }
}

/** Plays the chime. Resolves false when the browser hasn't allowed audio yet. */
export async function playNotificationSound(volume = 0.55): Promise<boolean> {
  const c = getCtx();
  if (!c) return false;
  if (c.state === "suspended") {
    try {
      await c.resume();
    } catch {
      return false;
    }
  }
  if (c.state !== "running") return false;

  const t = c.currentTime + 0.02;
  const master = c.createGain();
  master.gain.value = volume;
  const tone = c.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 8500;

  // Light echo for an airy, "glass" tail.
  const delay = c.createDelay(0.5);
  delay.delayTime.value = 0.12;
  const feedback = c.createGain();
  feedback.gain.value = 0.2;
  const wet = c.createGain();
  wet.gain.value = 0.22;

  master.connect(tone);
  tone.connect(c.destination);
  tone.connect(delay);
  delay.connect(feedback).connect(delay);
  delay.connect(wet).connect(c.destination);

  bell(c, master, 1046.5, t, 0.85, 0.5); // C6
  bell(c, master, 1568.0, t + 0.1, 1.15, 0.42); // G6

  // Release the graph once the tail has faded.
  setTimeout(() => {
    master.disconnect();
    tone.disconnect();
    delay.disconnect();
    feedback.disconnect();
    wet.disconnect();
  }, 2500);
  return true;
}

/* ---------- Per-browser on/off preference ---------- */

const PREF_KEY = "workhub.notifications.sound";
const LAST_KEY = "workhub.notifications.lastChimeAt";
const listeners = new Set<() => void>();

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundEnabled(on: boolean): void {
  try {
    localStorage.setItem(PREF_KEY, on ? "on" : "off");
  } catch {
    /* storage unavailable: the choice lasts for this page only */
  }
  listeners.forEach((l) => l());
}

export function subscribeSoundPref(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => e.key === PREF_KEY && cb();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Cross-tab de-duplication: with several WorkHub tabs open, only the first tab to see a notification chimes.
 * Returns true if this caller should play for a notification created at `createdAt` (ISO string).
 */
export function claimChime(createdAt: string): boolean {
  try {
    const last = localStorage.getItem(LAST_KEY) ?? "";
    if (createdAt <= last) return false;
    localStorage.setItem(LAST_KEY, createdAt);
    return true;
  } catch {
    return true;
  }
}
