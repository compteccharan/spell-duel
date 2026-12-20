/**
 * Spell Duel background music — CC0 loops served from /music/ (not bundled).
 *
 * Tracks:
 * - match: Vampire's Piano (TAD) — Practice, AI duel, live room screens
 * - lobby: Catmint (Kistol) — lobby, profile, callback, and other screens
 *
 * Prefer OGG (gapless loop); MP3 is attached as a fallback <source>.
 * Starts after the first user gesture; never throws on play() rejection.
 * Format choice uses <source type> so we never call HTMLMediaElement.canPlayType
 * (injected scripts can wrap that method into infinite recursion).
 *
 * Volume / crossfade use a Web Audio GainNode per element (HTMLMediaElement.volume
 * is unreliable on iOS Safari). Mute uses el.muted (+ pause) on every slot so a
 * mid-fade cannot restore audible output. If createMediaElementSource fails
 * (e.g. CORS), mute/pause still work; attenuation falls back to el.volume where writable.
 *
 * Live-test hooks (keep): each bed has data-testid={`music-${track}`}; window.__spellDuelMusic
 * exposes { current() } for the active track. unlockMusicFromGesture() is the shared
 * App / MuteToggle entry — call it from activation events (pointerup, touchend, click, keydown)
 * and retry until it returns true.
 */

import { useEffect } from "react";
import {
  getAudioContext,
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

const OGG_TYPE = 'audio/ogg; codecs="vorbis"';
const MP3_TYPE = "audio/mpeg";

/** Attach OGG then MP3 sources so the browser picks a playable file. */
function attachTrackSources(el: HTMLAudioElement, track: MusicTrack): void {
  const files = TRACK_FILES[track];
  const ogg = document.createElement("source");
  ogg.src = files.ogg;
  ogg.type = OGG_TYPE;
  const mp3 = document.createElement("source");
  mp3.src = files.mp3;
  mp3.type = MP3_TYPE;
  el.appendChild(ogg);
  el.appendChild(mp3);
}

function targetGain(): number {
  if (isMuted()) return 0;
  return getVolume() * MUSIC_GAIN;
}

type Slot = {
  el: HTMLAudioElement;
  gain: GainNode | null;
  source: MediaElementAudioSourceNode | null;
};

let slots: Partial<Record<MusicTrack, Slot>> = {};
let desired: MusicTrack | null = null;
let current: MusicTrack | null = null;
/** User has performed an activation gesture; play attempts are allowed. */
let unlocked = false;
/** At least one play() has resolved (or mute deferred unlock). */
let playbackOk = false;
let fadeRaf = 0;
/** Bumped by cancelFade so a stale safePlay resolve cannot start a crossfade. */
let fadeEpoch = 0;
let ready = false;

function setSlotGain(slot: Slot, level: number): void {
  if (slot.gain) {
    slot.gain.gain.value = level;
    return;
  }
  try {
    slot.el.volume = level;
  } catch {
    /* iOS may treat volume as read-only */
  }
}

function getSlotGain(slot: Slot): number {
  if (slot.gain) return slot.gain.gain.value;
  return slot.el.volume;
}

function tryRoute(slot: Slot): void {
  if (slot.source) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const source = ctx.createMediaElementSource(slot.el);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain);
    gain.connect(ctx.destination);
    slot.source = source;
    slot.gain = gain;
    try {
      slot.el.volume = 1;
    } catch {
      /* ignore */
    }
  } catch {
    /* CORS / already connected — mute/pause fallback only */
  }
}

function ensureSlot(track: MusicTrack): Slot {
  const existing = slots[track];
  if (existing) {
    tryRoute(existing);
    return existing;
  }

  const el = document.createElement("audio");
  el.loop = true;
  el.preload = "auto";
  el.setAttribute("data-testid", `music-${track}`);
  el.setAttribute("data-track", track);
  el.setAttribute("aria-hidden", "true");
  el.style.display = "none";
  el.volume = 1;
  attachTrackSources(el, track);
  document.body.appendChild(el);
  el.load();

  const slot: Slot = { el, gain: null, source: null };
  slots[track] = slot;
  tryRoute(slot);
  return slot;
}

function cancelFade(): void {
  fadeEpoch += 1;
  if (fadeRaf) {
    cancelAnimationFrame(fadeRaf);
    fadeRaf = 0;
  }
}

function applyMuteToAllSlots(): void {
  const muted = isMuted();
  const vol = targetGain();
  for (const track of Object.keys(slots) as MusicTrack[]) {
    const slot = slots[track];
    if (!slot) continue;
    slot.el.muted = muted;
    setSlotGain(slot, track === current && !muted ? vol : 0);
    if (muted) {
      slot.el.pause();
    }
  }
}

function safePlay(slot: Slot): Promise<boolean> {
  if (isMuted()) {
    slot.el.muted = true;
    return Promise.resolve(false);
  }
  slot.el.muted = false;
  const p = slot.el.play();
  if (p && typeof p.then === "function") {
    return p.then(
      () => true,
      () => false,
    );
  }
  return Promise.resolve(!slot.el.paused);
}

function crossfadeTo(next: MusicTrack): void {
  if (!hasWindow()) return;
  cancelFade();
  const epoch = fadeEpoch;

  const nextSlot = ensureSlot(next);
  const prev = current;
  const prevSlot = prev ? slots[prev] : null;

  const fromVol = prevSlot ? getSlotGain(prevSlot) : 0;
  setSlotGain(nextSlot, 0);

  // Keep the outgoing bed until the next track is actually playing — otherwise a
  // cold ensureSlot + load can silence the lobby for >1s, then snap in at full gain.
  void safePlay(nextSlot).then((ok) => {
    if (!ok || epoch !== fadeEpoch || desired !== next || current === next) return;

    playbackOk = true;
    current = next;
    publishTestApi();

    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / CROSSFADE_MS);
      const vol = targetGain();
      // While muted, keep both gains at 0 — never restore outgoing level from fromVol.
      if (isMuted()) {
        setSlotGain(nextSlot, 0);
        if (prevSlot) setSlotGain(prevSlot, 0);
      } else {
        setSlotGain(nextSlot, vol * t);
        if (prevSlot) setSlotGain(prevSlot, fromVol * (1 - t));
      }
      if (t < 1) {
        fadeRaf = requestAnimationFrame(step);
      } else {
        fadeRaf = 0;
        setSlotGain(nextSlot, vol);
        if (prevSlot) {
          setSlotGain(prevSlot, 0);
          prevSlot.el.pause();
        }
        applyMuteToAllSlots();
      }
    };
    fadeRaf = requestAnimationFrame(step);
  });
}

function syncPlayback(): void {
  if (!ready || !hasWindow() || !desired) return;
  if (!unlocked) return;

  applyMuteToAllSlots();

  if (isMuted()) {
    playbackOk = true;
    return;
  }

  if (current === desired) {
    const slot = ensureSlot(desired);
    setSlotGain(slot, targetGain());
    if (slot.el.paused) {
      void safePlay(slot).then((ok) => {
        if (ok) playbackOk = true;
      });
    } else {
      playbackOk = true;
    }
    return;
  }

  crossfadeTo(desired);
}

/**
 * Shared gesture unlock (App + MuteToggle). Use activation-triggering events
 * (pointerup, touchend, click, keydown) and call until this returns true.
 */
export function unlockMusicFromGesture(): boolean {
  try {
    ensureReady();
    unlocked = true;
    unlockAudio();
    for (const track of Object.keys(slots) as MusicTrack[]) {
      const slot = slots[track];
      if (slot) tryRoute(slot);
    }
    syncPlayback();
    return playbackOk;
  } catch {
    /* never let music break the game */
    return false;
  }
}

function ensureReady(): void {
  if (ready || !hasWindow()) return;
  ready = true;
  subscribeAudioSettings(() => {
    cancelFade();
    if (!unlocked) {
      applyMuteToAllSlots();
      return;
    }
    syncPlayback();
  });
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
  try {
    ensureReady();
    desired = track;
    syncPlayback();
  } catch {
    /* never let music break the game */
  }
}

/** Drive background music from App/screen level. */
export function useMusicTrack(track: MusicTrack): void {
  useEffect(() => {
    setMusicTrack(track);
  }, [track]);
}
