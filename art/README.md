# Spell Duel art pack

Everything here is drawn by code. No image models, no stock art. Pixel art is defined as scanline spans, character grids and small geometry helpers in `gen_art.py` (Python 3 standard library only) and written out as crisp SVG (`shape-rendering="crispEdges"`). Vector is used only for the rune circles and the countdown ring, where thin glowing lines look better than pixels.

```bash
python3 art/gen_art.py   # rebuilds shipped SVGs into public/art/ (deterministic)
                         # preview.html is written under art/ (not public/)
```

`public/art/art.css` is hand-written (not regenerated). Edit it directly; edit `PREVIEW_TEMPLATE` inside `gen_art.py` for the preview page.

Open `art/preview.html` after regenerating (it links CSS/SVGs under `../public/art/`).

**Keep the shipped layout.** `art.css` references everything relatively (`url("sprites/...")`). The app loads `<link rel="stylesheet" href="/art/art.css">` from `public/art/`.

Palette: deep navy/violet night (`#05031a` to `#43259f`), arcane cyan `#7df9ff`, gold `#ffd75e`, player violet `#6a3cc9`, rival ember `#b8301e`. Tier colours: grey `#9097ad`, green `#3fcf6e`, blue `#3d9bff`, purple `#b45cff`, gold `#ffb81f`, mythic rainbow.

---

## Files (under `public/art/`)

### sprites/ , 32x32 cells, scale with CSS (integer scale keeps pixels sharp: 4x = 128px, 6x = 192px)
| file | what |
|---|---|
| `player_sheet.svg` | violet wizard, 6 frames in a row, 192x32 viewBox. Order: idle0, idle1, cast0, cast1, cast2, hit. **Faces right.** |
| `rival_sheet.svg` | ember-red horned sorcerer, same 6 frames. **Already flipped to face left**, staff on the outer side. |
| `dummy_sheet.svg` | training dummy, 3 frames: idle0, idle1, hit (96x32). |
| `{player,rival}_{idle0,idle1,cast0,cast1,cast2,hit}.svg`, `dummy_{idle0,idle1,hit}.svg` | the same frames as single 32x32 files (use as `<img>` or for canvas). |

CSS: `.sd-sprite.sd-sprite--player|--rival|--dummy` plus a state class. Set the scale with `style="--s:6"` (default 4).
- `.is-idle`: 2-frame loop (infinite).
- `.is-cast`: plays cast0, cast1, cast2 once (0.72 s). Remove the class on `animationend` and add `.is-idle` back.
- `.is-hit`: static hit frame plus a 0.42 s shake/flash (rival shakes the mirrored way). `.is-ko`: topples and greys out.
- Wrapper helpers: `.sd-duelist` (contact shadow), `.sd-bob` (slow float).

### sigils/ , element icons
`fire ice lightning earth wind water shadow light arcane nature`: `<el>.svg` is 16x16 pixel art; `<el>_medal.svg` is a 24x24 round medallion for HUD chips.
CSS: `.sd-sigil.sd-sigil--<el>` (32px default, set width/height), add `.sd-sigil--medal` for the medallion, `.is-glow` for an element-coloured glow. Each class also sets `--el` to the element colour.

### tiers/ , frames, badges, gems for common, uncommon, rare, epic, legendary, mythic
| file | size | use |
|---|---|---|
| `frame_<tier>_card.svg` | 60x80 cells, 240x320 at 4px | card border, aspect 3:4. Interior is a dark translucent panel, so text sits straight on it. |
| `frame_<tier>_banner.svg` | 100x22 cells, 400x88 | spell announcement strip, aspect ~4.5:1 |
| `badge_<tier>.svg` | 15 cells high, drawn at 3x | pill with gem and the tier name in pixel letters (no webfont needed) |
| `gem_<tier>.svg` | 7x7 cells, 28x28 | tiny gem for lists |

CSS: tier class `.sd-tier--common|uncommon|rare|epic|legendary|mythic` (sets `--tier` and `--tier-glow`).
- Badge: `.sd-badge.sd-badge--<tier>` (add `.sd-badge--sm` for a 60 % chip). Gem: `.sd-gem.sd-gem--<tier>`.

### fx/
| file | size | use |
|---|---|---|
| `rune_circle_{violet,ember,gold}.svg` | 320x320, vector | self-animating combined circle |
| `rune_{outer,mid,inner}_{violet,ember,gold}.svg` | 320x320 | rings separately for CSS spin |
| `impact_burst.svg` / `impact_shards.svg` / `impact_bolt.svg` / `impact_void.svg` | impact FX |
| `flame_sheet.svg` | 4 frames of brazier flame |

### scene/ , layers (1120x540 each)
`layer_sky.svg`, `layer_stars.svg`, `layer_moon.svg`, `layer_far.svg`, `layer_mid.svg`, `layer_fog.svg`, `layer_ground.svg`, `layer_pillars.svg`, plus `scene_flat.svg` merged fallback.

### ui/
`hp_frame_player.svg`, `hp_frame_rival.svg`, `countdown_ring.svg`.

---

## Reduced motion
Under `prefers-reduced-motion: reduce`, `art.css` stops idle loops, bobbing, spinning runes, flames, fog drift, glow breathing and hue cycling. Sprite `.is-cast` / `.is-hit` keep a very short finite animation so `animationend` still fires (WizardSprite state callbacks). One-shot FX collapse to a short fade.
