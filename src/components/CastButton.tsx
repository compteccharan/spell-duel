type Props = {
  /** True while this cast is submitted or being judged. */
  judging: boolean;
  disabled: boolean;
};

export default function CastButton({ judging, disabled }: Props) {
  return (
    <button
      type="submit"
      className={judging ? "cast-btn cast-btn--busy" : "cast-btn"}
      data-testid="cast-button"
      disabled={disabled}
      aria-busy={judging}
    >
      {judging ? <span className="cast-spinner" aria-hidden /> : null}
      Cast
    </button>
  );
}
