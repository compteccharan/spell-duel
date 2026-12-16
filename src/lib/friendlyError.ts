import { ConvexError } from "convex/values";
import { errorMessage } from "./ui";

export type ClientErrorKind =
  | "room-full"
  | "room-missing"
  | "rate-limit"
  | "offline"
  | "other";

export type ClassifiedError = {
  kind: ClientErrorKind;
  message: string;
  /** Room, rate-limit, and network failures get a banner with retry. */
  banner: boolean;
};

function errorText(error: unknown): string {
  const parts: string[] = [];
  if (error instanceof ConvexError) {
    parts.push(
      typeof error.data === "string" ? error.data : JSON.stringify(error.data),
    );
  }
  if (error instanceof Error) parts.push(error.message);
  else if (typeof error === "string") parts.push(error);
  return parts.join(" ");
}

/** Map mutation failures to short arena copy. */
export function classifyClientError(
  error: unknown,
  fallback: string,
): ClassifiedError {
  const blob = errorText(error).toLowerCase();
  const offline =
    (typeof navigator !== "undefined" && navigator.onLine === false) ||
    /failed to fetch|networkerror|network request failed|load failed|offline|failed to connect|connection lost/.test(
      blob,
    );
  if (offline) {
    return {
      kind: "offline",
      banner: true,
      message:
        "The arena is out of reach. Check your connection, then try again.",
    };
  }
  if (/rate limit|too many requests|too many casts|\b429\b/.test(blob)) {
    return {
      kind: "rate-limit",
      banner: true,
      message: "The arena needs a moment. Wait briefly, then try again.",
    };
  }
  if (/room is full|room full/.test(blob)) {
    return {
      kind: "room-full",
      banner: true,
      message: "That room is full. Two wizards are already seated.",
    };
  }
  if (/room not found/.test(blob)) {
    return {
      kind: "room-missing",
      banner: true,
      message: "No open room matches that code.",
    };
  }
  return {
    kind: "other",
    banner: false,
    message: errorMessage(error, fallback),
  };
}
