import { ConvexError } from "convex/values";

export type FloatNum = { id: number; value: number; side: "you" | "dummy" };

export const CAST_FIZZLE = "The spell fizzled - try again";

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ConvexError && typeof error.data === "string") {
    return error.data;
  }
  return fallback;
}
