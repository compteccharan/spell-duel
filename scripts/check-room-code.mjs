/**
 * Tiny pure check for room-code helpers (no new dependencies).
 * Run: node scripts/check-room-code.mjs
 */
import assert from "node:assert/strict";

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 5;

function makeRoomCode(randomIndex) {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[randomIndex(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function isValidRoomCode(code) {
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

assert.equal(ROOM_CODE_ALPHABET.length, 32);
assert.equal(/[IO01]/.test(ROOM_CODE_ALPHABET), false);

let i = 0;
const code = makeRoomCode(() => (i++ % ROOM_CODE_ALPHABET.length));
assert.equal(code.length, 5);
assert.equal(isValidRoomCode(code), true);
assert.equal(isValidRoomCode("AAAA"), false);
assert.equal(isValidRoomCode("AAAAOI"), false);
assert.equal(isValidRoomCode("AAAA0"), false);

console.log("check-room-code: ok");
