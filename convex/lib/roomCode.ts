/**
 * Short shareable room codes: 5 chars from an unambiguous alphabet
 * (no I/O/0/1) so hosts can read them aloud without confusion.
 */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 5;

/** Build a room code using the provided random index picker (0 .. alphabet.length). */
export function makeRoomCode(
  randomIndex: (maxExclusive: number) => number,
): string {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[randomIndex(ROOM_CODE_ALPHABET.length)]!;
  }
  return code;
}

/** True when a string matches the room-code charset and length. */
export function isValidRoomCode(code: string): boolean {
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}
