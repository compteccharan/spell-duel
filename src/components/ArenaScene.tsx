import {
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";

const LAYERS = [
  "sky",
  "stars",
  "moon",
  "far",
  "mid",
  "fog",
  "ground",
  "pillars",
] as const;

type Props = {
  children?: ReactNode;
  className?: string;
  flash?: boolean;
  shake?: boolean;
};

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Parallax arena backdrop from public/art/scene.
 * Uses flat fallback under reduced motion or when layered CSS fails.
 */
export default function ArenaScene({
  children,
  className = "",
  flash = false,
  shake = false,
}: Props) {
  const [flat, setFlat] = useState(() => prefersReducedMotion());
  const [layersReady, setLayersReady] = useState(false);
  const [mx, setMx] = useState(0);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setFlat(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Defer heavy layer backgrounds until after first paint.
  useEffect(() => {
    if (flat) return;
    let cancelled = false;
    const id = window.requestAnimationFrame(() => {
      if (!cancelled) setLayersReady(true);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(id);
    };
  }, [flat]);

  useEffect(() => {
    if (flat) return;
    const img = new Image();
    img.onerror = () => setFlat(true);
    img.src = "/art/scene/layer_sky.svg";
  }, [flat]);

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (flat || prefersReducedMotion()) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const x = (e.clientX - rect.left) / Math.max(1, rect.width);
      setMx(Math.max(-1, Math.min(1, x * 2 - 1)));
    },
    [flat],
  );

  const onPointerLeave = useCallback(() => setMx(0), []);

  const sceneClass = [
    "sd-scene",
    "arena-scene",
    flash ? "is-flash" : "",
    shake ? "is-shake" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const style = {
    ["--mx" as string]: flat ? 0 : mx,
  } as CSSProperties;

  return (
    <div
      className={sceneClass}
      style={style}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      {flat || !layersReady ? (
        <div
          className="sd-scene__layer sd-scene__layer--flat"
          aria-hidden
          style={{
            backgroundImage: 'url("/art/scene/scene_flat.svg")',
            left: 0,
            width: "100%",
          }}
        />
      ) : (
        LAYERS.map((name) => (
          <div
            key={name}
            className={`sd-scene__layer sd-scene__layer--${name}`}
            aria-hidden
          />
        ))
      )}
      <div className="sd-scene__vignette" aria-hidden />
      <div className="arena-scene__stage">{children}</div>
    </div>
  );
}
