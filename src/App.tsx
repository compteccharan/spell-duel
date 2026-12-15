"use client";

import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";

export default function App() {
  const health = useQuery(api.myFunctions.health);

  return (
    <>
      <header className="sticky top-0 z-10 bg-light dark:bg-dark p-4 border-b-2 border-slate-200 dark:border-slate-800">
        Spell Duel
      </header>
      <main className="p-8 flex flex-col gap-8">
        <h1 className="text-4xl font-bold text-center">Spell Duel</h1>
        <p className="text-center text-slate-600 dark:text-slate-300">
          Typed-spell live 1v1 wizard duel. Setup scaffold only — game logic
          comes next.
        </p>
        <p className="text-center text-sm">
          Convex: {health === undefined ? "connecting…" : health.ok ? "ready" : "down"}
        </p>
        {/* TEMP: remove after verifying Sentry capture */}
        <button
          type="button"
          className="mx-auto px-4 py-2 border-2 border-slate-300 dark:border-slate-700"
          onClick={() => {
            throw new Error("Break the world");
          }}
        >
          Break the world
        </button>
      </main>
    </>
  );
}
