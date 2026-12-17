import { isBetterSpell } from "../../convex/lib/tierList";

/** Higher tier wins; damage breaks a tier tie. Same rule as the server. */
export const isBetterCast = isBetterSpell;
