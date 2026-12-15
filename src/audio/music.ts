/**
 * Spell Duel background music — CC0 loops served from /music/ (not bundled).
 *
 * Tracks:
 * - match: Vampire's Piano (TAD) — Practice, AI duel, live room screens
 * - lobby: Catmint (Kistol) — lobby, profile, callback, and other screens
 *
 * Prefer OGG (gapless loop); MP3 only when the browser cannot play OGG.
 * Starts after the first user gesture; never throws on play() rejection.
 */

import { useEffect } from "react";
import {
  getVolume,
  isMuted,
  subscribeAudioSettings,
  unlockAudio,
} from "./sfx";

export type MusicTrack = "match" | "lobby";

const MUSIC_GAIN = 0.3;
const CROSSFADE_MS = 1000;

const TRACK_FILES: Record<MusicTrack, { ogg: string; mp3: string }> = {
  match: {
    ogg: "/music/vampires-piano-loop.ogg",
    mp3: "/music/vampires-piano-loop.mp3",
  },
  lobby: {
    ogg: "/music/catmint-loop.ogg",
    mp3: "/music/catmint-loop.mp3",
  },
};

const hasWindow = (): boolean =>
  typeof window !== "undefined" && typeof document !== "undefined";

function prefersOgg(): boolean {
  if (!hasWindow()) return true;
  const probe = document.createElement("audio");
  const ogg = probe.canPlayType('audio/ogg; codecs="vorbis"');
  if (ogg === "probably" || ogg === "maybe") return true;
  const mp3 = probe.canPlayType("audio/mpeg");
  return !(mp3 === "probably" || mp3 === "maybe");
}

function srcFor(track: MusicTrack): string {
  const files = TRACK_FILES[track];
  return prefersOgg() ? files.ogg : files.mp3;
}

function targetVolume(): number {
  if (isMuted()) return 0;
  return getVolume() * MUSIC_GAIN;
}

type Slot = {
  track: MusicTrack;
  el: HTMLAudioElement;
};

let slots: Partial<Record<MusicTrack, Slot>> = {};
let desired: MusicTrack | null = null;
let current: MusicTrack | null = null;
let unlocked = false;
let gestureHooked = false;
let fadeRaf = 0;
let settingsUnsub: (() => void) | null = null;
let ready = false;

function ensureElement(track: MusicTrack): HTMLAudioElement {
  const existing = slots[track];
  if (existing) return existing.el;

  const el = document.createElement("audio");
  el.loop = true;
  el.preload = "auto";
  el.setAttribute("data-testid", `music-${track}`);
  el.setAttribute("data-track", track);
  el.setAttribute("aria-hidden", "true");
  el.style.display = "none";
  el.volume = 0;
  el.src = srcFor(track);
  document.body.appendChild(el);
  slots[track] = { track, el };
  return el;
}

function cancelFade(): void {
  if (fadeRaf) {
    cancelAnimationFrame(fadeRaf);
    fadeRaf = 0;
  }
}

function applyVolumesInstant(): void {
  const vol = targetVolume();
  for (const track of Object.keys(slots) as MusicTrack[]) {
    const slot = slots[track];
    if (!slot) continue;
    slot.el.volume = track === current ? vol : 0;
  }
}

function safePlay(el: HTMLAudioElement): void {
  const p = el.play();
  if (p && typeof p.catch === "function") {
    p.catch(() => {
      /* autoplay block or interrupt — ignore */
    });
  }
}

function crossfadeTo(next: MusicTrack): void {
  if (!hasWindow()) return;
  cancelFade();

  const nextEl = ensureElement(next);
  const prev = current;
  const prevEl = prev && prev !== next ? slots[prev]?.el : null;

  const startVol = targetVolume();
  const fromVol = prevEl ? prevEl.volume : 0;
  nextEl.volume = 0;
  if (startVol > 0 || !isMuted()) {
    safePlay(nextEl);
  }

  current = next;
  publishTestApi();

  if (prev === next) {
    nextEl.volume = startVol;
    return;
  }

  const t0 = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - t0) / CROSSFADE_MS);
    const vol = targetVolume();
    nextEl.volume = vol * t;
    if (prevEl) prevEl.volume = fromVol * (1 - t);
    if (t < 1) {
      fadeRaf = requestAnimationFrame(step);
    } else {
      fadeRaf = 0;
      nextEl.volume = vol;
      if (prevEl && prev && prev !== next) {
        prevEl.volume = 0;
        prevEl.pause();
      }
    }
  };
  fadeRaf = requestAnimationFrame(step);
}

function syncPlayback(): void {
  if (!ready || !hasWindow() || !desired) return;
  if (!unlocked) return;

  if (current === desired) {
    const el = ensureElement(desired);
    const vol = targetVolume();
    el.volume = vol;
    if (vol > 0 && el.paused) safePlay(el);
    else if (vol === 0) {
      /* keep element; muted volume is 0 */
    }
    return;
  }

  crossfadeTo(desired);
}

function onUnlock(): void {
  unlocked = true;
  unlockAudio();
  syncPlayback();
}

function hookGesture(): void {
  if (gestureHooked || !hasWindow()) return;
  gestureHooked = true;
  const once = () => {
    onUnlock();
  };
  window.addEventListener("pointerdown", once, { once: true });
  window.addEventListener("keydown", once, { once: true });
}

function ensureReady(): void {
  if (ready || !hasWindow()) return;
  ready = true;
  hookGesture();
  if (!settingsUnsub) {
    settingsUnsub = subscribeAudioSettings(() => {
      if (!current) {
        applyVolumesInstant();
        return;
      }
      const el = slots[current]?.el;
      if (!el) return;
      const vol = targetVolume();
      el.volume = vol;
      if (vol > 0 && el.paused && unlocked) safePlay(el);
    });
  }
  publishTestApi();
}

function publishTestApi(): void {
  if (!hasWindow()) return;
  window.__spellDuelMusic = {
    current: () => current,
  };
}

/** Set the active music bed. Safe to call before unlock; starts after gesture. */
export function setMusicTrack(track: MusicTrack): void {
  ensureReady();
  desired = track;
  syncPlayback();
}

export function getMusicTrack(): MusicTrack | null {
  return current;
}

/** Drive background music from App/screen level. */
export function useMusicTrack(track: MusicTrack): void {
  useEffect(() => {
    setMusicTrack(track);
  }, [track]);
}
