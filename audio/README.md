# Spell Duel sound pack

SFX are original and made by synthesis: oscillators, generated noise, filters, envelopes, Karplus-Strong plucks and a generated reverb impulse. There are no SFX samples and no AI audio models, so the pack is license-clean.

**Live synth** (`src/audio/sfx.ts`) is what the app uses for SFX: the Web Audio API builds every sound at runtime. No SFX audio files are needed.

**Background music** (`src/audio/music.ts`) plays two CC0 loops from `public/music/` (served lazily, not bundled). See root `README.md` credits.

The old synthesized ambient drone (`startAmbient` / pink-noise wind bed) was removed in session 8; it is no longer in the app bundle. The offline renderer no longer emits `ambient_loop`.

Offline renderer: `audio/gen_audio.py` (numpy + ffmpeg; falls back to pure Python if numpy is missing) can write WAV/OGG/MP3 for tooling or archival use. The game does not ship rendered SFX files.

## Files in this repo

| Path | What |
|---|---|
| `src/audio/sfx.ts` | Live Web Audio TypeScript source (zero runtime deps beyond the browser) |
| `src/audio/music.ts` | HTMLAudioElement bed music (OGG + MP3 fallback under `/music/`) |
| `public/music/` | CC0 loop files (Vampire's Piano, Catmint) |
| `audio/gen_audio.py` | Offline SFX renderer |

## API (`src/audio/sfx.ts`)

```ts
import {
  playCast, playImpact, playTierReveal, playTick, playFinalTick, playFizzle,
  playVictory, playDefeat, playUiClick,
  setMuted, isMuted, toggleMuted, setVolume, getVolume, unlockAudio, audioState,
  subscribeAudioSettings,
  ELEMENTS, TIERS, type Element, type Tier,
} from "./audio/sfx";
```

| Function | Sound |
|---|---|
| `playCast(element)` | Element cast. Unknown names fall back to `arcane`. |
| `playTierReveal(tier)` | Stinger when the tier badge appears. `mythical` → `mythic`. |
| `playImpact(tier)` | Hit landing; escalates with tier. |
| `playTick(secondsLeft?)` | Countdown tick; urgent below 5 s. |
| `playFinalTick()` | Time's-up tick. |
| `playFizzle()` | Timeout / lame spell. |
| `playVictory()` / `playDefeat()` | Match end stingers. |
| `playUiClick()` | Lobby / button click. |
| `setMuted` / `isMuted` / `toggleMuted` / `setVolume` / `getVolume` | Persist to `localStorage["spellduel.audio"]`. |
| `subscribeAudioSettings(fn)` | Mute/volume listener (music follows MuteToggle). |
| `unlockAudio()` | Optional early AudioContext resume. |
| `audioState()` | Debug: `"unavailable"` / `"not-created"` / `"suspended"` / `"running"` / `"closed"`. |

Behaviour: lazy AudioContext, autoplay-safe resume on first gesture, SSR no-ops, master bus compressor + soft limiter, errors never break the game.

## Music (`src/audio/music.ts`)

```ts
import { useMusicTrack, type MusicTrack } from "./audio/music";
// App-level: useMusicTrack(screen.kind === "practice" || … ? "match" : "lobby")
```

| Track | File | When |
|---|---|---|
| `match` | `vampires-piano-loop.{ogg,mp3}` | Practice, AI duel, live room |
| `lobby` | `catmint-loop.{ogg,mp3}` | Lobby, profile, callback, other |

OGG preferred (gapless); MP3 when `canPlayType` says OGG is unavailable. ~1 s crossfade; volume ~0.3× master under SFX; starts after first gesture.

## Integration notes (duel flow)

| Moment | Call |
|---|---|
| Lobby buttons | `playUiClick()` |
| Cast submit | `playCast(element)` |
| Server reject / timeout | `playFizzle()` |
| Tier badge appears | `playTierReveal(tier)` |
| Damage lands | `playImpact(tier)` |
| Countdown second | `playTick(secondsLeft)` |
| Match end | `playVictory()` / `playDefeat()` |
| Screen change | `useMusicTrack("match" \| "lobby")` at App level |

Rebuild offline SFX renders (optional):

```bash
python3 audio/gen_audio.py
```
