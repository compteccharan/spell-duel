type Props = {
  resetError: () => void;
};

/** Shown by Sentry.ErrorBoundary after it reports the render error. */
export default function ArenaErrorFallback({ resetError }: Props) {
  return (
    <div className="duel-shell">
      <div className="result-panel" role="alert">
        <p className="brand">Spell Duel</p>
        <h1 className="result-title">The spell backfired</h1>
        <p className="result-sub">
          Something unexpected broke the arena. You can return to the lobby and
          try again.
        </p>
        <button
          type="button"
          className="cast-btn"
          onClick={() => {
            resetError();
            window.history.replaceState({}, "", "/");
            window.location.assign("/");
          }}
        >
          Back to lobby
        </button>
      </div>
    </div>
  );
}
