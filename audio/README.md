# Spell Duel sound pack

All sounds are original and made by synthesis: oscillators, generated noise, filters, envelopes, Karplus-Strong plucks and a generated reverb impulse. There are no samples, no downloads and no AI audio models, so the pack is license-clean.

There are two versions:
1. **Live synth** (`sfx.ts`): the Web Audio API builds every sound at runtime. No audio files are needed and it adds about 30 KB of JS. **This is the recommended version.**
2. **Rendered files** (`files/ogg`, `files/mp3`, `files/wav`): the same designs rendered offline by `gen_audio.py`, for anyone who prefers files.

## Files

| Path | What |
|---|---|
| `sfx.ts` | TypeScript source, zero dependencies |
| `sfx.js` | esbuild IIFE bundle, exposes `window.SpellDuelSfx` (used by demo.html) |
| `sfx.esm.js` | esbuild ESM bundle |
| `gen_audio.py` | Offline renderer (numpy + ffmpeg; falls back to pure Python if numpy is missing) |
| `files/ogg/*.ogg` | 30 sounds, 4 to 46 KB each, plus the ambient loop at 112 KB |
| `files/mp3/*.mp3` | Same sounds, 1 to 35 KB each, plus ambient at 79 KB |
| `files/wav/*.wav` | Same sounds, 22.05 kHz mono 16-bit, mostly under 100 KB (a few are 100 to 118 KB; ambient is 689 KB) |
| `demo.html` | Button for every live sound, every rendered file, mute, volume, ambient and a mini turn simulation |
| `check_audio.py` | Measures duration, peak, RMS, clipping and size of every rendered file, and writes `measure_files.json` / `measure_files.txt` |
| `test_live.cjs` | Headless Chrome test that records the live synth output and checks lazy creation, mute/volume persistence and SSR safety. Writes `measure_live.json` |
| `analyze.py` | Spectral centroid, band energy, stereo width and the ambient loop seam. Writes `analysis.json` |

Sound names in `files/`: `cast_<element>` (fire, ice, lightning, earth, wind, water, shadow, light, arcane, nature), `reveal_<tier>` and `impact_<tier>` (common, uncommon, rare, epic, legendary, mythic), `tick`, `tick_urgent`, `tick_final`, `fizzle`, `victory`, `defeat`, `ui_click`, `ambient_loop`.

## API (sfx.ts)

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
| `playCast(element)` | Element cast. One of the 10 elements; unknown names fall back to `arcane`. Each call varies slightly (random noise offsets, crackle and bubble timing). |
| `playTierReveal(tier)` | Stinger when the tier badge appears. It escalates: common is a dull thud, uncommon an open fifth, rare a triad, epic bells with bass, legendary adds a shimmer sweep and sparkles, mythic is a wide shimmering bell chord over a detuned pad with the longest reverb. `mythical` is accepted as `mythic`. |
| `playImpact(tier)` | The hit landing. A pitch-dropping thud that gets deeper, with more reverb and a brighter magical ring as the tier rises. Mythic adds a sub boom and a shimmer tail. |
| `playTick(secondsLeft?)` | Countdown tick. Pass the whole seconds left: at 5 s and below the tick gets higher, louder and adds a double knock, ramping up as the time runs down. With no argument it plays the normal tick. |
| `playFinalTick()` | Time's-up tick: highest and loudest, double knock plus a low warning tone. |
| `playFizzle()` | Deflating "pfft" with a sad downward slide, for a timeout or a lame spell. |
| `playVictory()` / `playDefeat()` | Short brass fanfare (about 2.8 s) / descending minor sting with a rumble (about 2.7 s). |
| `playUiClick()` | Tiny click for buttons and lobby actions. |
| `startAmbient()` / `stopAmbient()` | Low D-minor drone with slow, non-repeating swells, an airy wind bed and sparse distant bells. Fades in over 4 s and out over 1.5 s. Calling it twice is safe. |
| `isAmbientPlaying()` | Boolean. |
| `setMuted(b)` / `isMuted()` / `toggleMuted()` | Mute. Saved to `localStorage["spellduel.audio"]`. |
| `setVolume(v)` / `getVolume()` | Volume from 0 to 1. Saved to the same key. |
| `unlockAudio()` | Optional: create or resume the context early, for example on the first lobby click. |
| `audioState()` | `"unavailable"`, `"not-created"`, `"suspended"`, `"running"` or `"closed"`. For debugging. |

Behaviour:
- **Lazy:** no AudioContext exists until the first sound call.
- **Autoplay policy:** the context resumes on the first `pointerdown`, `touchend`, `mousedown` or `keydown`, and every play call also tries to resume it.
- **SSR-safe:** with no `window` or `AudioContext`, every export is a no-op and nothing throws. This was checked by importing the ESM bundle in Node.
- **No clipping:** the master chain is gain, then a DynamicsCompressor (threshold -10 dB, ratio 8), then a soft-clip WaveShaper limiter (linear to 0.7, ceiling 0.98), then the master volume.
- **Reverb:** a ConvolverNode fed by a generated 2.6 s stereo impulse (decaying, progressively darkened noise plus early reflections). Each sound sends a different amount to it.
- **Errors never break the game:** every play call is wrapped in try/catch.

## Integration notes (duel flow)

Copy `sfx.ts` into the app, for example `src/audio/sfx.ts`. Vite compiles TS directly.

| Moment | Call |
|---|---|
| Lobby buttons (Practice, Create, Join, Copy link) | `playUiClick()` |
| Player presses Cast / submits the spell | `playCast(element)`. Use the element Gemini returns. If the judge hasn't answered yet, play `arcane` and let the reveal carry the tier. |
| Server rejects the cast, or the cast timer runs out | `playFizzle()` |
| Tier badge / announcement appears | `playTierReveal(tier)`, about 300 to 500 ms after the cast so the two don't blur together |
| Damage number pops and the HP bar drops | `playImpact(tier)`, about 150 to 250 ms after the reveal |
| Each second of the cast countdown | `playTick(secondsLeft)` once per whole second. Use `secondsLeft <= 5` to also switch the timer UI to its urgent style. |
| Countdown hits 0 | `playFinalTick()`, then `playFizzle()` if no spell was submitted |
| Match ends, local player won / lost | `playVictory()` / `playDefeat()`. Stop any countdown ticks first. |
| Duel screen mounts / unmounts, or the player returns to the lobby | `startAmbient()` / `stopAmbient()` |
| Opponent casts (live rooms) | Play `playCast(element)` for the enemy too. Optionally lower the volume slightly so your own casts stay in front. |

In React, call these inside event handlers or in a `useEffect` that reacts to new Convex data, for example when a new cast id appears in the match. Compare against the previous id so a re-render doesn't replay sounds. For countdown ticks, fire only when `Math.ceil(secondsLeft)` changes.

Opponent events arrive over the network without a user gesture. If the player hasn't clicked anything yet, the browser keeps audio suspended and those sounds are silently skipped, which is fine.

### Mute toggle UI suggestion
- Put a small round icon button (speaker / muted speaker, drawn as SVG to match the hand-made art) in the top-right corner of every screen, next to the room code.
- On click: `const m = toggleMuted();` and swap the icon. Add `aria-pressed={m}` and `aria-label={m ? "Unmute sound" : "Mute sound"}`.
- Optional: a small volume slider that appears on hover or long-press, wired to `setVolume`.
- The setting persists across reloads, so read `isMuted()` on mount to draw the right icon.
- Keyboard: bind `M` to `toggleMuted()`.

### Using the files instead
```ts
const sfx = new Audio("/audio/cast_fire.ogg");
sfx.volume = 0.8;
sfx.play().catch(() => {}); // rejected before a user gesture
```
Use `.ogg` with `.mp3` as a fallback. For the ambient loop, prefer the WAV or OGG: MP3 encoders add padding that can cause a small gap at the loop point.

## Demo
```bash
cd /workspace/spell-duel-assets/audio
python3 -m http.server 8765
# open http://localhost:8765/demo.html
```
Rebuild the bundles with:
```bash
/workspace/spell-duel/node_modules/.bin/esbuild sfx.ts --bundle --format=iife --global-name=SpellDuelSfx --outfile=sfx.js
/workspace/spell-duel/node_modules/.bin/esbuild sfx.ts --bundle --format=esm --outfile=sfx.esm.js
python3 gen_audio.py && python3 check_audio.py && node test_live.cjs
```

## Measured results
See `measure_files.txt` (rendered files) and `measure_live.json` (live synth recorded in headless Chrome). No rendered file has clipped samples. Live-synth peaks sit between -7.4 and -3.0 dBFS, and the ambient is about -11 dBFS peak.
