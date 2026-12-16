type Props = {
  message: string;
  onRetry?: () => void;
  onBack?: () => void;
  backLabel?: string;
};

/** Friendly failure for room, rate-limit, and network errors. */
export default function ErrorBanner({
  message,
  onRetry,
  onBack,
  backLabel = "Back to lobby",
}: Props) {
  return (
    <div className="error-banner" role="alert">
      <p className="error-banner__text">{message}</p>
      <div className="lobby-actions">
        {onRetry ? (
          <button type="button" className="cast-btn" onClick={onRetry}>
            Retry
          </button>
        ) : null}
        {onBack ? (
          <button type="button" className="ghost-btn" onClick={onBack}>
            {backLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
