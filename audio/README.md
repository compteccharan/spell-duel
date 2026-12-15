# Spell Duel sound pack

All sounds are original and made by synthesis: oscillators, generated noise, filters, envelopes, Karplus-Strong plucks and a generated reverb impulse. There are no samples, no downloads and no AI audio models, so the pack is license-clean.

**Live synth** (`src/audio/sfx.ts`) is what the app uses: the Web Audio API builds every sound at runtime. No audio files are needed.

Offline renderer: `audio/gen_audio.py` (numpy + ffmpeg; falls back to pure Python if numpy is missing) can write WAV/OGG/MP3 for tooling or archival use. The game does not ship rendered files.

## Files in this repo

| Path | What |
|---|---|
| `src/audio/sfx.ts` | Live Web Audio TypeScript source (zero runtime deps beyond the browser) |
| `audio/gen_audio.py` | Offline renderer |

## API (`src/audio/sfx.ts`)

```ts
import {
  playCast, playImpact, playTierReveal, playTick, playFinalTick, playFizzle,
  playVictory, playDefeat, playUiClick, startAmbient, stopAmbient,
  setMuted, isMuted, toggleMuted, setVolume, getVolume, unlockAudio, audioState,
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
| `startAmbient()` / `stopAmbient()` | Arena drone; safe to call twice. |
| `setMuted` / `isMuted` / `toggleMuted` / `setVolume` / `getVolume` | Persist to `localStorage["spellduel.audio"]`. |
| `unlockAudio()` | Optional early AudioContext resume. |
| `audioState()` | Debug: `"unavailable"` / `"not-created"` / `"suspended"` / `"running"` / `"closed"`. |

Behaviour: lazy AudioContext, autoplay-safe resume on first gesture, SSR no-ops, master bus compressor + soft limiter, errors never break the game.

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
| Enter / leave arena | `startAmbient()` / `stopAmbient()` |

Rebuild offline renders (optional):

```bash
python3 audio/gen_audio.py
```
