# Spell Duel art pack

Everything here is drawn by code. No image models, no stock art. Pixel art is defined as scanline spans, character grids and small geometry helpers in `gen_art.py` (Python 3 standard library only) and written out as crisp SVG (`shape-rendering="crispEdges"`). Vector is used only for the rune circles and the countdown ring, where thin glowing lines look better than pixels.

    python3 gen_art.py        # rebuilds every SVG and preview.html in place (deterministic, ~1 s)

`art.css` and the hand-written bits of `preview.html` are the only things not generated from scratch: edit `art.css` directly, and edit `PREVIEW_TEMPLATE` inside `gen_art.py` for the preview page.

Open `preview.html` (animated, Chrome-tested) or look at `preview.png` / `preview_stage.png`.

**Keep the folder layout.** `art.css` references everything relatively (`url("sprites/...")`). Copy the whole folder into the app's `public/art/` (or import the CSS from a bundler that rewrites urls) and `<link rel="stylesheet" href="/art/art.css">`.

Palette: deep navy/violet night (`#05031a` to `#43259f`), arcane cyan `#7df9ff`, gold `#ffd75e`, player violet `#6a3cc9`, rival ember `#b8301e`. Tier colours: grey `#9097ad`, green `#3fcf6e`, blue `#3d9bff`, purple `#b45cff`, gold `#ffb81f`, mythic rainbow.

---

## Files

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
| `badge_<tier>.svg` | 15 cells high, drawn at 3x: common 171x45, uncommon 225x45, rare 135x45, epic 135x45, legendary 225x45, mythic 171x45 | pill with gem and the tier name in pixel letters (no webfont needed) |
| `gem_<tier>.svg` | 7x7 cells, 28x28 | tiny gem for lists |

The ladder: plain grey bevel, then green with leaf corners, blue with sapphire corners, purple with big amethyst corners and a top gem, gold with ruby corners, a crown, rune dots in the groove and twinkles, then mythic with a rainbow border, white-gold gems and a hue that cycles forever (the animation lives **inside** the SVG, so it also runs as a CSS background or `<img>`; it switches itself off under `prefers-reduced-motion`).

CSS: tier class `.sd-tier--common|uncommon|rare|epic|legendary|mythic` (sets `--tier` and `--tier-glow`).
- Card: `<div class="sd-frame sd-frame--card sd-tier--epic sd-glow"><div class="sd-frame__body">...</div></div>`
- Banner: `.sd-frame.sd-frame--banner` with the same body wrapper. `.sd-frame__body` is inset to clear the ornaments (use it instead of padding, because % padding would use the parent's width).
- `.sd-glow`: glow ladder: none, faint, steady, breathing (epic), strong breathing (legendary), colour-cycling (mythic). `.sd-tier-text` colours text with the tier colour. `.sd-reveal` is a slam-in animation.
- Badge: `.sd-badge.sd-badge--<tier>` (add `.sd-badge--sm` for a 60 % chip). Gem: `.sd-gem.sd-gem--<tier>`.

### fx/
| file | size | use |
|---|---|---|
| `rune_circle_{violet,ember,gold}.svg` | 320x320, vector | self-animating combined circle (outer ring turns clockwise, middle counter-clockwise, inner clockwise, soft pulse). Drop in as `<img>`. |
| `rune_{outer,mid,inner}_{violet,ember,gold}.svg` | 320x320 | the three rings separately, so CSS can spin them at different speeds or speed them up while charging |
| `impact_burst.svg` | 48x48 cells, 192x192 | fire / generic hit |
| `impact_shards.svg` | 48x48, 192x192 | ice |
| `impact_bolt.svg` | 40x56, 160x224 | lightning, strikes down from above the target |
| `impact_void.svg` | 48x48, 192x192 | shadow / blackhole swirl |
| `flame_sheet.svg` | 4 frames of 16x24 cells (48x72 each at 3x) | brazier flame |

Rune circle CSS: `<div class="sd-rune sd-rune--violet sd-rune--ground" style="--rs:300px"><i class="sd-rune__outer"></i><i class="sd-rune__mid"></i><i class="sd-rune__inner"></i></div>`. `--rs` is the diameter, `.sd-rune--ground` tilts it flat onto the floor (perspective 70 deg), `.is-charging` brightens and spins faster, `.is-idle` dims it. Variants: `--violet` (player), `--ember` (rival), `--gold`.

Impact CSS: put an absolutely positioned `.sd-fx.sd-fx--burst|shards|bolt|void` on the target (its box is centred on the point you position it at; bolt hangs upward from it) and add `.is-play` to fire the one-shot animation. To replay: remove the class, force reflow, add it again, or inject a fresh element and remove it on `animationend`. `.sd-dmg` is a floating damage number.
Flame: `<i class="sd-flame" style="left:..;top:.."></i>` (48x72, absolute).

### scene/ , layers (1120x540 each, 280x135 cells at 4px)
`layer_sky.svg` (dithered night gradient + aurora), `layer_stars.svg` (twinkles by itself), `layer_moon.svg`, `layer_far.svg` (ridges + distant castle), `layer_mid.svg` (tower skyline, floating islands), `layer_fog.svg` (translucent), `layer_ground.svg` (perspective flagstones + dais), `layer_pillars.svg` (foreground pillars, banners, braziers). `scene_flat.svg` is all of them merged into one 400 KB image as a fallback.
CSS: a 960x540 viewport `.sd-scene` containing `.sd-scene__layer.sd-scene__layer--sky|stars|moon|far|mid|fog|ground|pillars` in that order (each is 1120px wide, shifted -80px, so it can slide 80px both ways). Parallax: set `--mx` (-1..1) on `.sd-scene` from a pointermove handler; each layer multiplies it by its own depth. `.sd-scene__vignette` darkens the edges. `.is-flash` / `.is-shake` are one-shot screen effects for big hits.
Layout used in the preview (viewport coordinates): feet line y=440, duelists at x=260 and x=700 (192px sprites, `--s:6`), rune circles centred under them, braziers' flames at left:32px/872px top:292px.

### ui/
| file | size | use |
|---|---|---|
| `hp_frame_player.svg`, `hp_frame_rival.svg` | 160x18 cells, 320x36 | HP bar frame with a **transparent window**; the rival one is mirrored (cap on the right). A glare/shadow overlay is baked into the frame. |
| `countdown_ring.svg` | 120x120 | cast timer ring (standalone file drains in a loop for demo; for the game, inline it) |

HP bar: `<div class="sd-hp sd-hp--player" style="--hp:.72"><div class="sd-hp__window"><i class="sd-hp__trail"></i><i class="sd-hp__fill"></i></div></div>` (`--rival` for the other side; the fill anchors to the right there). Update `--hp` (0 to 1); the pale `__trail` lags behind for the "chunk lost" effect (give it the previous value). `.is-low` pulses, `.is-hit` shakes. The window in px of the 320x36 art: player x48-308, rival x12-272, y10-26.
Countdown ring: inline the SVG inside `<div class="sd-ring-wrap" style="--cast-time:15s">...<span class="sd-ring__num">15</span></div>`. The ring drains cyan to gold to red over `--cast-time` through CSS (`.sd-ring__prog` stroke-dashoffset 0 to 100, pathLength=100). For exact sync with the server, drive `stroke-dashoffset` from JS instead (fraction elapsed x 100). `.is-paused`, `.is-urgent` (number pulses red) are helpers. The ring keeps draining under reduced motion on purpose because it is information, not decoration.

---

## Typical wiring

```html
<div class="sd-scene" id="arena"> <!-- 8 layer divs --> 
  <div class="sd-rune sd-rune--violet sd-rune--ground" style="--rs:300px;position:absolute;left:110px;top:280px">...</div>
  <div class="sd-duelist" style="position:absolute;left:164px;top:244px;--s:6"><div class="sd-bob"><div class="sd-sprite sd-sprite--player is-idle" style="--s:6"></div></div></div>
  ...
</div>
```
```js
function cast(casterEl, targetEl, fxHost, tier, fx) {            // fx: "burst" | "shards" | "bolt" | "void"
  casterEl.classList.replace("is-idle", "is-cast");
  casterEl.addEventListener("animationend", () => casterEl.classList.replace("is-cast", "is-idle"), { once: true });
  setTimeout(() => {                                               // let the cast frames play first
    targetEl.classList.replace("is-idle", "is-hit");
    targetEl.addEventListener("animationend", () => targetEl.classList.replace("is-hit", "is-idle"), { once: true });
    fxHost.innerHTML = '<div class="sd-fx sd-fx--' + fx + ' is-play"></div>';
  }, 520);
}
```
Suggested element to impact mapping: fire/light to `burst`, ice/water/wind to `shards`, lightning to `bolt`, shadow/arcane to `void`, earth/nature to `burst` (or `shards`).

## Reduced motion
Under `prefers-reduced-motion: reduce` art.css stops idle loops, bobbing, spinning runes, flames, fog drift, glow breathing and hue cycling, removes shakes and flashes, and turns one-shot effects into a short fade. Sprite state changes (cast and hit frames) still happen. SVG-internal animations (mythic hue, twinkles, rune circle files) gate themselves with the same media query.

## Known limits
- Palette is baked into the SVGs, so CSS cannot recolour an `<img>` / background; ask for another variant from the generator (rune circles already have three palettes via `RUNE_PAL`).
- Card and banner frames are pixel art on a 4px grid: at other sizes they stretch to non-integer pixel sizes (slightly uneven pixels, still fine). Best at 240x320 / 400x88 or exact multiples.
- Only tested in Chrome 157 (headless). `translate` (parallax) and `aspect-ratio` need a current browser; `zoom` is used only for the small badge and the preview page.
- No audio and no projectile/travel sprites: only the impact effects.
