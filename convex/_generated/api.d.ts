/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ai_model from "../ai/model.js";
import type * as ai_rivalAgent from "../ai/rivalAgent.js";
import type * as ai_rivals from "../ai/rivals.js";
import type * as ai_runAiTurn from "../ai/runAiTurn.js";
import type * as aiDuel from "../aiDuel.js";
import type * as health from "../health.js";
import type * as judge from "../judge.js";
import type * as judgement from "../judgement.js";
import type * as leaderboard from "../leaderboard.js";
import type * as lib_aiSchedule from "../lib/aiSchedule.js";
import type * as lib_constants from "../lib/constants.js";
import type * as lib_duel from "../lib/duel.js";
import type * as lib_elements from "../lib/elements.js";
import type * as lib_identity from "../lib/identity.js";
import type * as lib_leaderboard from "../lib/leaderboard.js";
import type * as lib_llmErrors from "../lib/llmErrors.js";
import type * as lib_llmGate from "../lib/llmGate.js";
import type * as lib_memoryText from "../lib/memoryText.js";
import type * as lib_names from "../lib/names.js";
import type * as lib_roomCode from "../lib/roomCode.js";
import type * as lib_roomDuel from "../lib/roomDuel.js";
import type * as lib_scoring from "../lib/scoring.js";
import type * as lib_stats from "../lib/stats.js";
import type * as lib_tierList from "../lib/tierList.js";
import type * as lib_tiers from "../lib/tiers.js";
import type * as llmBreaker from "../llmBreaker.js";
import type * as memory from "../memory.js";
import type * as memoryLog from "../memoryLog.js";
import type * as players from "../players.js";
import type * as rooms from "../rooms.js";
import type * as spells from "../spells.js";
import type * as testHelpers from "../testHelpers.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "ai/model": typeof ai_model;
  "ai/rivalAgent": typeof ai_rivalAgent;
  "ai/rivals": typeof ai_rivals;
  "ai/runAiTurn": typeof ai_runAiTurn;
  aiDuel: typeof aiDuel;
  health: typeof health;
  judge: typeof judge;
  judgement: typeof judgement;
  leaderboard: typeof leaderboard;
  "lib/aiSchedule": typeof lib_aiSchedule;
  "lib/constants": typeof lib_constants;
  "lib/duel": typeof lib_duel;
  "lib/elements": typeof lib_elements;
  "lib/identity": typeof lib_identity;
  "lib/leaderboard": typeof lib_leaderboard;
  "lib/llmErrors": typeof lib_llmErrors;
  "lib/llmGate": typeof lib_llmGate;
  "lib/memoryText": typeof lib_memoryText;
  "lib/names": typeof lib_names;
  "lib/roomCode": typeof lib_roomCode;
  "lib/roomDuel": typeof lib_roomDuel;
  "lib/scoring": typeof lib_scoring;
  "lib/stats": typeof lib_stats;
  "lib/tierList": typeof lib_tierList;
  "lib/tiers": typeof lib_tiers;
  llmBreaker: typeof llmBreaker;
  memory: typeof memory;
  memoryLog: typeof memoryLog;
  players: typeof players;
  rooms: typeof rooms;
  spells: typeof spells;
  testHelpers: typeof testHelpers;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
