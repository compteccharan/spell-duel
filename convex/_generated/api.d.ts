/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as health from "../health.js";
import type * as judge from "../judge.js";
import type * as judgement from "../judgement.js";
import type * as lib_constants from "../lib/constants.js";
import type * as lib_duel from "../lib/duel.js";
import type * as lib_roomCode from "../lib/roomCode.js";
import type * as lib_scoring from "../lib/scoring.js";
import type * as lib_tierList from "../lib/tierList.js";
import type * as lib_tiers from "../lib/tiers.js";
import type * as rooms from "../rooms.js";
import type * as spells from "../spells.js";
import type * as testHelpers from "../testHelpers.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  health: typeof health;
  judge: typeof judge;
  judgement: typeof judgement;
  "lib/constants": typeof lib_constants;
  "lib/duel": typeof lib_duel;
  "lib/roomCode": typeof lib_roomCode;
  "lib/scoring": typeof lib_scoring;
  "lib/tierList": typeof lib_tierList;
  "lib/tiers": typeof lib_tiers;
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
