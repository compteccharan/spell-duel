/**
 * Pure check for room-code helpers (imports the real Convex module).
 * Run: node scripts/check-room-code.mts
 */
import assert from "node:assert/strict";
import {
  isValidRoomCode,
  makeRoomCode,
  ROOM_CODE_ALPHABET,
} from "../convex/lib/roomCode.ts";

assert.equal(ROOM_CODE_ALPHABET.length, 32);
assert.equal(/[IO01]/.test(ROOM_CODE_ALPHABET), false);

let i = 0;
const code = makeRoomCode(() => i++ % ROOM_CODE_ALPHABET.length);
assert.equal(code.length, 5);
assert.equal(isValidRoomCode(code), true);
assert.equal(isValidRoomCode("AAAA"), false);
assert.equal(isValidRoomCode("AAAAOI"), false);
assert.equal(isValidRoomCode("AAAA0"), false);

console.log("check-room-code: ok");
