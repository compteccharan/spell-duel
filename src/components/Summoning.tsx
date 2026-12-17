type Props = {
  label?: string;
};

/** Skeleton shown while a Convex query is still loading. */
export default function Summoning({ label = "Summoning..." }: Props) {
  return (
    <div className="summoning" role="status" aria-live="polite">
      <p className="summoning__label">{label}</p>
      <div className="summoning__bars" aria-hidden>
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
