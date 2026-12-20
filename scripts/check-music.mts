/**
 * Music format selection must not call HTMLMediaElement.canPlayType.
 * A recursive wrap of that method (as injected preload scripts sometimes do)
 * throws RangeError: Maximum call stack size exceeded — SPELL-DUEL-1.
 *
 * Run: node scripts/check-music.mts
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const musicSrc = readFileSync(new URL("../src/audio/music.ts", import.meta.url), "utf8");

assert.equal(
  /\bcanPlayType\s*\(/.test(musicSrc),
  false,
  "music.ts must not call canPlayType; use <source type> instead",
);
assert.match(musicSrc, /document\.createElement\("source"\)/);
assert.match(musicSrc, /audio\/ogg; codecs="vorbis"/);
assert.match(musicSrc, /audio\/mpeg/);
assert.match(musicSrc, /attachTrackSources/);

const chrome =
  process.env.CHROME_PATH ||
  ["google-chrome", "google-chrome-stable", "chrome", "chromium"].find((bin) => {
    const probe = spawnSync(bin, ["--version"], { encoding: "utf8" });
    return probe.status === 0;
  });

if (!chrome) {
  console.log("check-music: source guards ok (Chrome not found; skipped browser repro)");
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), "spell-duel-music-"));
const htmlPath = join(dir, "repro.html");
writeFileSync(
  htmlPath,
  `<!doctype html>
<html><body>
<pre id="out"></pre>
<script>
const lines = [];
HTMLMediaElement.prototype.canPlayType = function (type) {
  return this.canPlayType(type);
};
try {
  document.createElement("audio").canPlayType('audio/ogg; codecs="vorbis"');
  lines.push("probe: no throw");
} catch (e) {
  lines.push("probe: " + e.name + ": " + e.message);
}
try {
  const el = document.createElement("audio");
  const ogg = document.createElement("source");
  ogg.src = "/music/catmint-loop.ogg";
  ogg.type = 'audio/ogg; codecs="vorbis"';
  const mp3 = document.createElement("source");
  mp3.src = "/music/catmint-loop.mp3";
  mp3.type = "audio/mpeg";
  el.appendChild(ogg);
  el.appendChild(mp3);
  document.body.appendChild(el);
  el.load();
  lines.push("sources: no throw");
} catch (e) {
  lines.push("sources: " + e.name + ": " + e.message);
}
document.getElementById("out").textContent = lines.join("\\n");
</script>
</body></html>`,
);

const profile = mkdtempSync(join(tmpdir(), "spell-duel-chrome-"));
const dumped = spawnSync(
  chrome,
  [
    "--headless",
    "--disable-gpu",
    "--no-sandbox",
    `--user-data-dir=${profile}`,
    "--virtual-time-budget=3000",
    "--dump-dom",
    `file://${htmlPath}`,
  ],
  { encoding: "utf8", timeout: 25000 },
);

assert.equal(dumped.status, 0, dumped.stderr || "Chrome dump-dom failed");
assert.match(
  dumped.stdout,
  /probe: RangeError: Maximum call stack size exceeded/,
  "recursive canPlayType wrap must still reproduce the production RangeError",
);
assert.match(
  dumped.stdout,
  /sources: no throw/,
  "source-element format selection must survive a recursive canPlayType wrap",
);

console.log("check-music: ok");
