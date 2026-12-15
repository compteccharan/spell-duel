import type { SoundName } from "./types";
import {
  playCast,
  playDefeat,
  playFizzle,
  playImpact,
  playTick,
  playTierReveal,
  playVictory,
} from "../audio/sfx";

/**
 * Compatibility sound API → live Web Audio pack in src/audio/sfx.ts.
 * Prefer calling sfx helpers directly from screens for element/tier detail.
 */
export function playSound(name: SoundName): void {
  switch (name) {
    case "cast":
      playCast("arcane");
      break;
    case "hit":
      playImpact("common");
      break;
    case "fizzle":
      playFizzle();
      break;
    case "epic":
      playTierReveal("epic");
      break;
    case "timer":
      playTick();
      break;
    case "ko":
      playVictory();
      break;
    case "defeat":
      playDefeat();
      break;
    default:
      break;
  }
}
