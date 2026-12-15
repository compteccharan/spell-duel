type Props = {
  side: "you" | "opponent";
  className?: string;
};

/** Placeholder wizard silhouette — replace with art pack sprite later. */
export function WizardSprite({ side, className = "" }: Props) {
  return (
    <div
      className={`asset-wizard asset-wizard-${side} ${className}`.trim()}
      aria-hidden
      data-asset="wizard-sprite"
      data-side={side}
    />
  );
}
