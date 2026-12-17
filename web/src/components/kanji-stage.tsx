"use client";

import { useQuery } from "@tanstack/react-query";
import { Play } from "lucide-react";
import * as React from "react";

import { useMe } from "@/hooks/use-me";
import { get } from "@/lib/api";
import { cn } from "@/lib/utils";

type KanjiArt = { char: string; strokes: string[]; status: "none" | "drawing" | "ready" | "failed"; scene: string | null };

/** "drawing" → strokes are being inked; "scene" → the picture fades in under them; "done" → resting state. */
type Phase = "drawing" | "scene" | "done";

const INK = "#2E2B33";
const PAPER = "#F6EFE1";

function useReducedMotion() {
  const [reduced, setReduced] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

export function useKanjiAnimations() {
  const { data: me } = useMe();
  const reduced = useReducedMotion();
  return me?.settings.kanji_animations !== false && !reduced;
}

export function useKanjiArt(char: string) {
  return useQuery<KanjiArt>({
    queryKey: ["kanji-art", char],
    queryFn: () => get<KanjiArt>(`/kanji/ja/${encodeURIComponent(char)}/art`),
    staleTime: 24 * 60 * 60_000,
    // A scene being drawn shows up by itself when it's ready.
    refetchInterval: (q) => (q.state.data?.status === "drawing" ? 8000 : false),
    enabled: !!char,
  });
}

/**
 * A kanji written stroke by stroke (KanjiVG order), then its memory-hook scene
 * fading in underneath: the scene is drawn on the kanji's own strokes, so the
 * character stays where it is (softened to a faint outline) and you can see how
 * it came from the picture. ▶ replays it; a tap skips to the end.
 *
 * `mode="strokes"` only writes the kanji (small tiles). With animations off (or
 * reduced motion) it shows the finished state with a still picture.
 */
export function KanjiStage({ char, mode = "full", autoPlay = true, delay = 0, className, label }: {
  char: string;
  mode?: "full" | "strokes";
  autoPlay?: boolean;
  delay?: number;
  className?: string;
  label?: string;
}) {
  const animate = useKanjiAnimations();
  const { data } = useKanjiArt(char);
  const strokes = data?.strokes ?? [];
  const sceneUrl = mode === "full" && data?.scene ? `${data.scene}${animate ? "" : "&still=1"}` : null;
  const [run, setRun] = React.useState(0);
  const [phase, setPhase] = React.useState<Phase>("done");
  const [loaded, setLoaded] = React.useState(false);
  const paths = React.useRef<(SVGPathElement | null)[]>([]);
  const running = React.useRef<{ anims: Animation[]; timers: number[] }>({ anims: [], timers: [] });

  const stop = React.useCallback(() => {
    running.current.anims.forEach((a) => a.cancel());
    running.current.timers.forEach((t) => window.clearTimeout(t));
    running.current = { anims: [], timers: [] };
  }, []);

  // Autoplay once per kanji, as soon as the strokes are here.
  const started = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!animate || !autoPlay || !strokes.length || started.current === char) return;
    started.current = char;
    setRun((r) => r + 1);
  }, [animate, autoPlay, strokes.length, char]);

  React.useEffect(() => {
    if (!run || !strokes.length) return;
    stop();
    setPhase("drawing");
    const els = paths.current.slice(0, strokes.length).filter(Boolean) as SVGPathElement[];
    const lengths = els.map((p) => p.getTotalLength() || 1);
    const total = lengths.reduce((a, b) => a + b, 0);
    const budget = mode === "full" ? Math.min(3000, 420 * els.length) : Math.min(1500, 220 * els.length);
    const gap = mode === "full" ? 70 : 40;
    let t = delay;
    els.forEach((p, i) => {
      const duration = Math.max(mode === "full" ? 160 : 90, (budget * lengths[i]) / total);
      running.current.anims.push(p.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
        { duration, delay: t, fill: "both", easing: "cubic-bezier(.35,0,.25,1)" }));
      t += duration + gap;
    });
    running.current.timers.push(window.setTimeout(() => setPhase(mode === "full" ? "scene" : "done"), t + 150));
    if (mode === "full") running.current.timers.push(window.setTimeout(() => setPhase("done"), t + 1600));
    return stop;
  }, [run, strokes.length, mode, delay, stop]);

  const skip = () => {
    if (phase === "done") return;
    running.current.anims.forEach((a) => a.finish());
    running.current.timers.forEach((tm) => window.clearTimeout(tm));
    setPhase("done");
  };

  const sceneShown = !!sceneUrl && loaded && phase !== "drawing";
  const hidden = run > 0 && phase === "drawing"; // strokes start un-inked until their animation runs
  const small = mode === "strokes";

  return (
    <div
      className={cn("relative aspect-square select-none overflow-hidden", small ? "rounded-xl" : "rounded-[2rem] border-2 shadow-sm", className)}
      style={{ background: PAPER }}
      onClick={skip}
      role="img"
      aria-label={label ?? `Kanji ${char}`}
    >
      {sceneUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={sceneUrl}
          alt=""
          draggable={false}
          onLoad={() => setLoaded(true)}
          className={cn("absolute inset-0 size-full transition-opacity duration-[1100ms] ease-out", sceneShown ? "opacity-100" : "opacity-0")}
        />
      )}
      {strokes.length > 0 ? (
        <svg viewBox="0 0 109 109" className="absolute inset-0 size-full" aria-hidden>
          <g fill="none" stroke={INK} strokeLinecap="round" strokeLinejoin="round"
             className={cn("transition-opacity duration-700", phase === "drawing" ? "opacity-10" : "opacity-0")} strokeWidth={3}>
            {strokes.map((d, i) => <path key={i} d={d} />)}
          </g>
          <g fill="none" stroke={INK} strokeLinecap="round" strokeLinejoin="round" strokeWidth={small ? 4 : 3.4}
             className={cn("transition-opacity duration-[1400ms] ease-out", sceneShown ? "opacity-25 delay-300" : "opacity-100")}>
            {strokes.map((d, i) => (
              <path
                key={i}
                ref={(el) => { paths.current[i] = el; }}
                d={d}
                pathLength={1}
                strokeDasharray="1 1"
                style={{ strokeDashoffset: hidden ? 1 : 0 }}
              />
            ))}
          </g>
        </svg>
      ) : (
        <span className={cn("absolute inset-0 flex items-center justify-center font-jp leading-none", small ? "text-4xl" : "text-[100px]")}
              style={{ color: INK }} lang="ja">{char}</span>
      )}
      {sceneShown && (
        <span
          className="absolute bottom-2.5 right-2.5 flex size-10 animate-rise items-center justify-center rounded-xl font-jp text-2xl leading-none shadow-sm"
          style={{ background: "rgba(246,239,225,.92)", color: INK }}
          lang="ja"
          aria-hidden
        >
          {char}
        </span>
      )}
      {animate && strokes.length > 0 && phase === "done" && !small && (
        <button
          type="button"
          aria-label={`Replay the ${char} animation`}
          onClick={(e) => { e.stopPropagation(); setRun((r) => r + 1); }}
          className="absolute bottom-2.5 left-2.5 flex size-10 items-center justify-center rounded-full shadow-sm transition hover:scale-105"
          style={{ background: "rgba(246,239,225,.92)", color: INK }}
        >
          <Play className="size-4 translate-x-px fill-current" />
        </button>
      )}
    </div>
  );
}
