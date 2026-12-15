# Spell Duel

Typed-spell live 1v1 wizard duel. Built for Convex Build Break.

## Art and audio

- **Art:** hand-drawn by code — regenerate with `python3 art/gen_art.py` (writes SVGs into `public/art/`; preview under `art/preview.html`). See `art/README.md`.
- **SFX:** Web Audio synth in `src/audio/sfx.ts`; offline renderer `python3 audio/gen_audio.py`. See `audio/README.md`.
- **Music:** CC0 loops in `public/music/` via `src/audio/music.ts` — [Vampire's Piano](https://opengameart.org/content/vampires-piano) by TAD (match) and [Catmint](https://opengameart.org/content/catmint) by Kistol (lobby). Not AI-generated.
- No AI image or audio models.
