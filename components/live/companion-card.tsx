"use client";

import {
  useEffect,
  useRef,
  useState,
  type DetailedHTMLProps,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { HeartIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CHOICE_STYLES } from "@/lib/live";
import { petAssetUrl } from "@/lib/pet-asset-path";
import type { PetMe } from "@/lib/pets";
import { cn } from "@/lib/utils";

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": DetailedHTMLProps<
        HTMLAttributes<HTMLElement> & {
          src?: string;
          alt?: string;
          loading?: "auto" | "lazy" | "eager";
          autoplay?: boolean;
          "animation-name"?: string;
          "auto-rotate"?: boolean;
          "camera-controls"?: boolean;
          "disable-zoom"?: boolean;
          "interaction-prompt"?: string;
          "shadow-intensity"?: string | number;
          "shadow-softness"?: string | number;
          exposure?: string | number;
          "camera-orbit"?: string;
          "max-camera-orbit"?: string;
          "camera-target"?: string;
          "field-of-view"?: string;
          "min-field-of-view"?: string;
          "max-field-of-view"?: string;
        },
        HTMLElement
      >;
    }
  }
}

export type CompanionPhase = "asking" | "answered" | "correct" | "wrong";

const BUBBLE_COPY: Record<CompanionPhase, { title: string; sub: string }> = {
  asking: { title: "สู้ๆ เลือกเลย!", sub: "ตอบถูกได้แต้มไปสุ่มไข่ใบใหม่" },
  answered: { title: "ส่งแล้ว ลุ้นด้วยกันนะ", sub: "รอผู้สอนเปิดเฉลย" },
  correct: { title: "เก่งมาก! ถูกต้อง", sub: "แต้มเข้ากระเป๋าแล้ว" },
  wrong: { title: "ไม่เป็นไรน้า", sub: "ข้อหน้าเอาคืนด้วยกัน" },
};

const CHOICE_TINTS = [
  { tile: "bg-primary-soft", chip: "bg-primary text-primary-foreground" },
  { tile: "bg-amber-accent-soft", chip: "bg-amber-accent text-white" },
  { tile: "bg-rose-50 dark:bg-destructive/15", chip: "bg-destructive text-white" },
  { tile: "bg-success-soft", chip: "bg-success text-white" },
] as const;

export function QuizTopBar({
  index,
  total,
  score,
  rightSlot,
}: {
  index: number;
  total: number;
  score: number;
  rightSlot: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between border-b border-border px-1 pb-2.5">
      <span className="text-sm font-semibold text-muted-foreground">
        ข้อที่ {index + 1} จาก {total}
      </span>

      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-accent/40 bg-amber-accent-soft px-2.5 py-1 text-[13px] font-bold text-amber-accent-strong tabular-nums">
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="2" className="fill-amber-400 text-amber-accent-strong" />
          </svg>
          {score.toLocaleString()}
        </span>
        {rightSlot}
      </div>
    </div>
  );
}

export const EGG_CAMERA_ORBIT = "0deg 78deg 105%";
export const EGG_FIELD_OF_VIEW: string | undefined = undefined;
export const EGG_IDLE_ANIMATION = "Idle";
export const PET_TAP_CLIPS = ["Enter", "Dance"] as const;

/** Pick the first preferred clip name present in `available`, or `null` if none match. */
export function pickClip(
  available: readonly string[] | undefined | null,
  preferred: readonly string[],
): string | null {
  if (!available?.length) return null;
  for (const name of preferred) {
    if (available.includes(name)) return name;
  }
  return null;
}

type ModelViewerHandle = HTMLElement & {
  loaded?: boolean;
  availableAnimations?: string[];
  animationName?: string;
  pause?: () => void;
  play?: (options?: { repetitions?: number }) => void;
};

export function PetModelViewer({
  src,
  alt,
  animationName,
  repetitions,
  onFinished,
  tapClips,
  loopClips,
  onClips,
  cameraOrbit = "0deg 78deg 105%",
  maxCameraOrbit,
  cameraTarget,
  fieldOfView,
  minFieldOfView,
  maxFieldOfView,
  loading,
  interactive = false,
  shadowIntensity,
  shadowSoftness,
  className,
}: {
  src: string;
  alt: string;
  animationName?: string;
  repetitions?: number;
  onFinished?: () => void;
  tapClips?: readonly string[];
  /** Loop the first of these clips present in the model (applied on load); keep the default clip if none match. Pass a module-level constant. */
  loopClips?: readonly string[];
  /** Called with the model's available clip names once it has loaded. */
  onClips?: (clips: string[]) => void;
  cameraOrbit?: string;
  maxCameraOrbit?: string;
  cameraTarget?: string;
  fieldOfView?: string;
  minFieldOfView?: string;
  maxFieldOfView?: string;
  loading?: "auto" | "lazy" | "eager";
  interactive?: boolean;
  shadowIntensity?: string | number;
  shadowSoftness?: string | number;
  className?: string;
}) {
  const [reduceMotion, setReduceMotion] = useState(false);
  const viewerRef = useRef<ModelViewerHandle | null>(null);
  const onFinishedRef = useRef(onFinished);
  const onClipsRef = useRef(onClips);
  const hasOnClips = Boolean(onClips);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const draggedRef = useRef(false);
  const playingTapClipRef = useRef(false);
  useEffect(() => {
    onFinishedRef.current = onFinished;
    onClipsRef.current = onClips;
  }, [onFinished, onClips]);

  useEffect(() => {
    void import("@google/model-viewer");
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      setReduceMotion(mq.matches);
      if (mq.matches) {
        if (playingTapClipRef.current && viewerRef.current) {
          playingTapClipRef.current = false;
          viewerRef.current.animationName = animationName;
        }
        viewerRef.current?.pause?.();
      } else if (repetitions === undefined && !playingTapClipRef.current) {
        viewerRef.current?.play?.();
      }
    };
    const t = setTimeout(sync, 0);
    mq.addEventListener("change", sync);
    return () => {
      clearTimeout(t);
      mq.removeEventListener("change", sync);
    };
  }, [repetitions, animationName]);

  // Declared before the one-shot effect so a clip switch lands before play({ repetitions }) in the same commit.
  useEffect(() => {
    if (!loopClips?.length) return;
    const el = viewerRef.current;
    if (!el) return;
    const applyLoopClip = () => {
      const clip = pickClip(el.availableAnimations, loopClips);
      if (clip) el.animationName = clip;
    };
    el.addEventListener("load", applyLoopClip);
    if (el.loaded) applyLoopClip();
    return () => el.removeEventListener("load", applyLoopClip);
  }, [src, loopClips]);

  useEffect(() => {
    const el = viewerRef.current;
    if (!el || !hasOnClips) return;
    const report = () => onClipsRef.current?.(el.availableAnimations ?? []);
    el.addEventListener("load", report);
    if (el.loaded) report();
    return () => el.removeEventListener("load", report);
  }, [src, hasOnClips]);

  useEffect(() => {
    if (repetitions === undefined || reduceMotion) return;
    const el = viewerRef.current;
    if (!el) return;

    const startOneShot = () => {
      el.play?.({ repetitions });
    };
    const handleFinished = () => {
      onFinishedRef.current?.();
    };

    el.addEventListener("load", startOneShot);
    el.addEventListener("finished", handleFinished);
    if (el.loaded) startOneShot();

    return () => {
      el.removeEventListener("load", startOneShot);
      el.removeEventListener("finished", handleFinished);
    };
  }, [src, animationName, repetitions, reduceMotion]);

  useEffect(() => {
    playingTapClipRef.current = false;
  }, [src]);

  useEffect(() => {
    if (!tapClips?.length) return;
    const el = viewerRef.current;
    if (!el) return;

    const handleTapFinished = () => {
      if (!playingTapClipRef.current) return;
      playingTapClipRef.current = false;
      el.animationName = animationName;
      if (reduceMotion) {
        el.pause?.();
      } else {
        el.play?.();
      }
    };

    el.addEventListener("finished", handleTapFinished);
    return () => {
      el.removeEventListener("finished", handleTapFinished);
    };
  }, [src, animationName, tapClips, reduceMotion]);

  function triggerTapClip() {
    if (!tapClips?.length || playingTapClipRef.current) return;
    const el = viewerRef.current;
    if (!el) return;
    const clip = pickClip(el.availableAnimations, tapClips);
    if (!clip) return;
    playingTapClipRef.current = true;
    el.animationName = clip;
    el.play?.({ repetitions: 1 });
  }

  function handlePointerDown(e: PointerEvent<HTMLElement>) {
    if (!tapClips?.length) return;
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
    draggedRef.current = false;
  }

  function handlePointerMove(e: PointerEvent<HTMLElement>) {
    if (!tapClips?.length || draggedRef.current || !pointerDownPosRef.current) return;
    if (Math.hypot(e.clientX - pointerDownPosRef.current.x, e.clientY - pointerDownPosRef.current.y) > 8) {
      draggedRef.current = true;
    }
  }

  function handleClick(e: React.MouseEvent<HTMLElement>) {
    if (!tapClips?.length) return;
    const start = pointerDownPosRef.current;
    const dragged = draggedRef.current;
    pointerDownPosRef.current = null;
    draggedRef.current = false;
    if (dragged || (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8)) {
      return;
    }
    triggerTapClip();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (!tapClips?.length) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      triggerTapClip();
    }
  }

  return (
    <model-viewer
      ref={viewerRef}
      src={src}
      alt={alt}
      loading={loading}
      autoplay={!reduceMotion && repetitions === undefined}
      animation-name={animationName}
      auto-rotate={interactive && !reduceMotion ? true : undefined}
      camera-controls={interactive ? true : undefined}
      disable-zoom
      interaction-prompt="none"
      shadow-intensity={shadowIntensity}
      shadow-softness={shadowSoftness}
      exposure="1.05"
      camera-orbit={cameraOrbit}
      max-camera-orbit={maxCameraOrbit}
      camera-target={cameraTarget}
      field-of-view={fieldOfView}
      min-field-of-view={minFieldOfView}
      max-field-of-view={maxFieldOfView}
      tabIndex={tapClips?.length && !interactive ? 0 : undefined}
      role={tapClips?.length && !interactive ? "button" : undefined}
      onPointerDown={tapClips?.length ? handlePointerDown : undefined}
      onPointerMove={tapClips?.length ? handlePointerMove : undefined}
      onClick={tapClips?.length ? handleClick : undefined}
      onKeyDown={tapClips?.length ? handleKeyDown : undefined}
      className={cn(
        "size-full bg-transparent",
        !interactive && !tapClips?.length && "pointer-events-none",
        tapClips?.length && "cursor-pointer",
        className,
      )}
    />
  );
}

const PODIUM_WALK_MS = 1800;
const PODIUM_PHI_DEG = 75;
const PODIUM_REST_THETA_DEG = 0;
const PODIUM_MAX_ORBIT = "Infinity 180deg 200m";
const CLIPS_WALK = ["Walk"] as const;
const CLIPS_DANCE = ["Dance"] as const;
const CLIPS_ENTER = ["Enter"] as const;
const CLIPS_IDLE = ["Idle"] as const;
const PODIUM_CANVAS_H = 2.5; // stage height above floor row / box height
const PODIUM_FLOOR_MARGIN = 0.7; // stage extends this fraction of the box below the floor (crouch / landing poses)
const PODIUM_FILL = 0.85; // standing (Idle) height / box height
const PODIUM_MAX_WIDTH = 1.3; // standing width cap / box width

type PodiumViewer = HTMLElement & {
  loaded?: boolean;
  updateComplete?: Promise<unknown>;
  availableAnimations?: string[];
  animationName?: string;
  currentTime: number;
  duration: number;
  play?: () => void;
  pause?: () => void;
  getBoundingBoxCenter?: () => { x: number; y: number; z: number };
  getDimensions?: () => { x: number; y: number; z: number };
  getIdealAspect?: () => number;
  getCameraOrbit?: () => { theta: number; phi: number; radius: number };
  getFieldOfView?: () => number;
  cameraTarget?: string;
  cameraOrbit?: string;
  fieldOfView?: string;
  jumpCameraToGoal?: () => void;
};

interface PodiumGeom { floorY: number; h: number; wide: number; cx: number; cz: number }

/**
 * Absolute camera for a stage of stageH px whose floor row sits marginPx above the stage bottom.
 * Camera orbits target T=(cx,ty,cz) at radius R, polar phi. A point q metres above T has NDC
 * y = q sin(phi) / ((R - q cos(phi)) * tanHalf). Pin the floor (q=-a) to NDC -yf (yf = 1 - 2 margin / stageH) and
 * the model top (q=h-a) to -yf + K, K = 2 * heightPx / stageH:
 *   c a^2 + (R - h c) a - yf h R / K = 0,   tanHalf = a sin(phi) / (yf (R + a c)),   ty = floorY + a.
 */
function solvePodiumCamera(g: PodiumGeom, boxW: number, boxH: number, stageH: number, marginPx: number) {
  const phi = (PODIUM_PHI_DEG * Math.PI) / 180;
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  const radiusM = Math.max(6, g.h * 8);
  const heightPx = Math.min(PODIUM_FILL * boxH, (PODIUM_MAX_WIDTH * boxW * g.h) / g.wide);
  const k = (2 * heightPx) / stageH;
  const yf = 1 - (2 * marginPx) / stageH;
  const b = radiusM - g.h * c;
  const a = (-b + Math.sqrt(b * b + (4 * c * yf * g.h * radiusM) / k)) / (2 * c);
  const tanHalf = (a * s) / (yf * (radiusM + a * c));
  // Screen px per metre of world height at the floor (derivative of the NDC formula).
  const ppmV = ((stageH / 2) * s * radiusM) / ((radiusM + a * c) ** 2 * tanHalf);
  return { radiusM, targetY: g.floorY + a, tanHalf, ppmV, heightPx };
}

const nextFrames = (n: number) =>
  new Promise<void>((resolve) => {
    const step = (): void => (n-- <= 0 ? resolve() : void requestAnimationFrame(step));
    step();
  });

/** Lowest/highest opaque row (CSS px from the stage top) of the pet in model-viewer's 2D scene canvas. */
async function sampleSilhouette(mv: PodiumViewer, stageW: number, stageH: number, boxW: number) {
  const root = mv.shadowRoot;
  let canvas: HTMLCanvasElement | null = null;
  for (let i = 0; i < 20 && !canvas; i++) {
    canvas = root?.querySelector("canvas.show") ?? null;
    if (!canvas) await nextFrames(1);
  }
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return null;
  const dpr = window.devicePixelRatio || 1;
  const x0 = Math.max(0, Math.floor((stageW / 2 - 1.6 * boxW) * dpr));
  const w = Math.min(canvas.width - x0, Math.ceil(3.2 * boxW * dpr));
  const h = Math.min(canvas.height, Math.ceil(stageH * dpr));
  if (w <= 0 || h <= 0) return null;
  const data = ctx.getImageData(x0, 0, w, h).data;
  const rowHasPixel = (y: number) => {
    for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 24) return true;
    return false;
  };
  let top = 0, bottom = h - 1;
  while (top < h && !rowHasPixel(top)) top++;
  if (top >= h) return null;
  while (bottom > top && !rowHasPixel(bottom)) bottom--;
  return { top: top / dpr, bottom: (bottom + 1) / dpr };
}

/**
 * Podium partner: waits `delayMs`, walks in from `from` (facing its travel direction) over PODIUM_WALK_MS,
 * then turns to the camera and celebrates: Dance loop, else Enter once then Idle, else Idle.
 * No Walk clip or reduced motion: no walk-in, appears in place.
 * Rendered on a `fixed`, pointer-events-none stage centred on the pet box and reaching the viewport edges, so the
 * canvas never crops the pet; the stage is translated for the walk-in. No ancestor may have a transform.
 */
export function PodiumPet({
  src,
  alt,
  from = "left",
  delayMs = 0,
  offset = "900%",
  waitFor = true,
  celebrate = true,
  onReady,
  onArrived,
  className,
}: {
  src: string;
  alt: string;
  from?: "left" | "right";
  /** Delay before walking, counted from when `waitFor` is true and the model is calibrated. */
  delayMs?: number;
  /** Start distance as a percentage of the pet box width (the stage is fixed, so it starts off-screen). */
  offset?: string;
  /** Hold the walk-in until true (host: until every podium model has loaded, so the stagger order holds). */
  waitFor?: boolean;
  /** Hold the celebration (Idle while waiting) until true. */
  celebrate?: boolean;
  /** Called once when the model is loaded and calibrated. */
  onReady?: () => void;
  /** Called once when the pet is in place (immediately after calibration if it has no Walk clip or motion is reduced). */
  onArrived?: () => void;
  className?: string;
}) {
  const [clips, setClips] = useState<string[] | null>(null);
  const [reduce, setReduce] = useState(false);
  const [stage, setStage] = useState<"off" | "walking" | "arrived">("off");
  const [enterDone, setEnterDone] = useState(false);
  const [calibrated, setCalibrated] = useState<{ src: string; radiusM: number | null; done: boolean } | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const stageEl = stageRef.current;
    const mv = stageEl?.querySelector("model-viewer") as PodiumViewer | null | undefined;
    if (!wrap || !stageEl || !mv) return;
    let cancelled = false;
    let calibrating = false;
    let dirty = false;
    let busy = false;
    let geom: PodiumGeom | null = null;
    let rafId = 0;
    let lay = { key: "", W: 0, H: 0, m: 0, boxW: 0, boxH: 0 };
    let solved = { ppmV: 1, heightPx: 1 };
    // Keeps the stage centred on the box's floor-centre, wide enough to reach both viewport edges. True if size changed.
    const layout = () => {
      const box = wrap.getBoundingClientRect();
      if (!box.width || !box.height) return false;
      const vw = document.documentElement.clientWidth;
      const ax = box.left + box.width / 2;
      const m = Math.round(PODIUM_FLOOR_MARGIN * box.height);
      const H = Math.round(PODIUM_CANVAS_H * box.height) + m;
      const W = Math.ceil((2 * Math.max(ax, vw - ax) + box.width) / 8) * 8;
      const st = stageEl.style;
      st.left = `${ax - W / 2}px`;
      st.top = `${box.bottom + m - H}px`;
      st.width = `${W}px`;
      st.height = `${H}px`;
      st.setProperty("--bw", `${box.width}px`);
      const key = `${W}x${H}x${box.width}`;
      const changed = key !== lay.key;
      lay = { key, W, H, m, boxW: box.width, boxH: box.height };
      return changed;
    };
    // Absolute camera (no auto framing): floor row and pixel height depend only on the stage size and the model.
    const runApply = async () => {
      if (!geom || !lay.W) return;
      const { W, H, m, boxW, boxH } = lay;
      const sol = solvePodiumCamera(geom, boxW, boxH, H, m);
      solved = { ppmV: sol.ppmV, heightPx: sol.heightPx };
      const orbit = mv.getCameraOrbit?.();
      const thetaDeg = orbit ? (orbit.theta * 180) / Math.PI : PODIUM_REST_THETA_DEG;
      mv.cameraTarget = `${geom.cx}m ${sol.targetY}m ${geom.cz}m`;
      mv.cameraOrbit = `${thetaDeg}deg ${PODIUM_PHI_DEG}deg ${sol.radiusM}m`;
      // model-viewer widens the vertical FOV by max(1, idealAspect / stageAspect); undo that, then verify.
      let reqTan = sol.tanHalf / Math.max(1, (mv.getIdealAspect?.() ?? 0) / (W / H));
      for (let i = 0; i < 3; i++) {
        mv.fieldOfView = `${((2 * Math.atan(reqTan) * 180) / Math.PI).toFixed(4)}deg`;
        await mv.updateComplete;
        if (cancelled) return;
        mv.jumpCameraToGoal?.();
        const eff = Math.tan(((mv.getFieldOfView?.() ?? 0) * Math.PI) / 360);
        if (!(eff > 0) || Math.abs(eff - sol.tanHalf) / sol.tanHalf < 0.005) break;
        reqTan *= sol.tanHalf / eff;
      }
      setCalibrated((prev) =>
        prev?.src === src && prev.radiusM === sol.radiusM ? prev : { src, radiusM: sol.radiusM, done: prev?.src === src && prev.done },
      );
    };
    const schedule = async () => {
      if (busy) {
        dirty = true;
        return;
      }
      busy = true;
      do {
        dirty = false;
        await runApply();
      } while (dirty && !cancelled);
      busy = false;
    };
    const onLoad = async () => {
      calibrating = true;
      const idle = mv.availableAnimations?.includes("Idle") ? "Idle" : null;
      const prev = mv.animationName;
      try {
        await mv.updateComplete;
        if (cancelled) return;
        layout();
        const c = mv.getBoundingBoxCenter?.();
        const d = mv.getDimensions?.();
        if (!c || !d || !(d.y > 0)) return;
        geom = { floorY: c.y - d.y / 2, h: d.y, wide: Math.max(d.x, d.z, 0.01), cx: c.x, cz: c.z };
        if (idle) {
          mv.animationName = idle;
          mv.pause?.();
        }
        // The bind-pose bbox is only a first guess: pin floor and height from the rendered Idle silhouette (max 2 rounds).
        for (let round = 0; round < 2 && !cancelled; round++) {
          await runApply();
          if (!idle || cancelled) break;
          const rows: { top: number; bottom: number }[] = [];
          for (const frac of [0, 0.5]) {
            mv.currentTime = (mv.duration || 0) * frac;
            await nextFrames(4);
            if (cancelled) return;
            const r = await sampleSilhouette(mv, lay.W, lay.H, lay.boxW);
            if (r) rows.push(r);
          }
          if (!rows.length) break;
          const top = Math.min(...rows.map((r) => r.top));
          const bottom = Math.max(...rows.map((r) => r.bottom));
          const floorErr = lay.H - lay.m - bottom; // + = pet floats above the floor row
          const hPx = bottom - top;
          if (Math.abs(floorErr) < 1.5 && Math.abs(hPx - solved.heightPx) < 0.02 * solved.heightPx) break;
          geom = {
            ...geom,
            floorY: geom.floorY + floorErr / solved.ppmV,
            h: Math.max(0.01, (geom.h * hPx) / solved.heightPx),
          };
        }
      } finally {
        if (idle) {
          mv.animationName = prev ?? "";
          if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) mv.play?.();
        }
        calibrating = false;
        if (!cancelled) {
          setCalibrated((p) => ({ src, radiusM: p?.src === src ? p.radiusM : null, done: true }));
          if (dirty) void schedule();
        }
      }
    };
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      if (layout() && geom) {
        if (calibrating) dirty = true;
        else void schedule();
      }
    };
    tick();
    mv.addEventListener("load", onLoad);
    if (mv.loaded) void onLoad();
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      mv.removeEventListener("load", onLoad);
    };
  }, [src]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduce(mq.matches);
    const t = setTimeout(sync, 0);
    mq.addEventListener("change", sync);
    return () => {
      clearTimeout(t);
      mq.removeEventListener("change", sync);
    };
  }, []);

  const done = calibrated?.src === src && calibrated.done;
  const skipWalk = reduce || (clips !== null && !clips.includes("Walk"));

  useEffect(() => {
    if (clips && done) onReady?.();
  }, [clips, done, onReady]);

  useEffect(() => {
    if (!clips || !done || skipWalk || !waitFor) return;
    const t1 = setTimeout(() => setStage("walking"), delayMs);
    const t2 = setTimeout(() => setStage("arrived"), delayMs + PODIUM_WALK_MS);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [clips, done, skipWalk, waitFor, delayMs]);

  const st = skipWalk && clips && done ? "arrived" : stage;
  useEffect(() => {
    if (st === "arrived") onArrived?.();
  }, [st, onArrived]);

  const hasDance = clips?.includes("Dance") ?? false;
  const enterOnce =
    !reduce && celebrate && st === "arrived" && !hasDance && !enterDone && (clips?.includes("Enter") ?? false);
  let loopClips: readonly string[];
  if (reduce) {
    loopClips = CLIPS_IDLE;
  } else if (st !== "arrived") {
    loopClips = CLIPS_WALK;
  } else if (!celebrate) {
    loopClips = CLIPS_IDLE;
  } else if (hasDance) {
    loopClips = CLIPS_DANCE;
  } else if (enterOnce) {
    loopClips = CLIPS_ENTER;
  } else {
    loopClips = CLIPS_IDLE;
  }
  const activeRadiusM = calibrated?.src === src ? calibrated.radiusM : null;
  const orbitRadius = activeRadiusM !== null ? `${activeRadiusM}m` : "105%";
  const orbit =
    st === "arrived" || reduce || skipWalk || !clips
      ? `${PODIUM_REST_THETA_DEG}deg ${PODIUM_PHI_DEG}deg ${orbitRadius}`
      : `${from === "left" ? -90 : 90}deg ${PODIUM_PHI_DEG}deg ${orbitRadius}`;
  const startShift = `calc(${from === "left" ? "-" : ""}${(parseFloat(offset) || 900) / 100} * var(--bw, 100px))`;

  return (
    <div ref={wrapRef} className={cn("pointer-events-none relative", className)}>
      <div
        ref={stageRef}
        className={cn("pointer-events-none fixed", !done && "opacity-0")}
        style={{
          transform: st === "off" && !reduce && done ? `translateX(${startShift})` : "translateX(0)",
          transition: st === "walking" ? `transform ${PODIUM_WALK_MS}ms linear` : "none",
        }}
      >
        <PetModelViewer
          src={src}
          alt={alt}
          loading="eager"
          loopClips={loopClips}
          repetitions={enterOnce ? 1 : undefined}
          onFinished={() => setEnterDone(true)}
          onClips={setClips}
          cameraOrbit={orbit}
          maxCameraOrbit={PODIUM_MAX_ORBIT}
          minFieldOfView="2deg"
          maxFieldOfView="120deg"
        />
      </div>
    </div>
  );
}

export function CompanionCard({
  phase,
  score,
  gain = 0,
  petMe = null,
}: {
  phase: CompanionPhase;
  score: number;
  gain?: number;
  /** Result of GET /api/pets/me; null = not loaded or failed (shows the egg, hides the egg bar). */
  petMe?: PetMe | null;
}) {
  const avatarAnim =
    phase === "correct" ? "mv-hop" : phase === "wrong" ? "mv-droop" : "mv-idle";
  const bubble = BUBBLE_COPY[phase];
  const barWidth = Math.min(100, Math.max(0, score));
  const eggModelUrl = petAssetUrl("pets/egg.glb");
  const partner = petMe?.partner ?? null;
  const hasPartnerModel = Boolean(partner?.modelUrl);
  const petName = partner?.name ?? "ไข่ใบใหม่";
  const eggProgress = petMe
    ? Math.min(100, Math.max(0, Math.round(((petMe.balance + score) / petMe.eggPrice) * 100)))
    : null;

  return (
    <div className="relative flex flex-col gap-2.5 rounded-[24px] border-2 border-amber-accent/45 bg-card p-3 text-card-foreground shadow-sm">
      <div className="flex items-center gap-3">
        <div
          className={cn(
            "relative size-[104px] shrink-0 rounded-full border-2 border-primary bg-primary p-[5px] shadow-sm sm:size-[116px]",
            avatarAnim,
          )}
        >
          <div className="size-full rounded-full bg-amber-accent-soft p-1">
            <div className="size-full overflow-hidden rounded-full border-2 border-border bg-primary-soft">
              <PetModelViewer
                src={hasPartnerModel ? partner!.modelUrl : eggModelUrl}
                alt={`${petName} คู่หูของคุณ`}
                tapClips={hasPartnerModel ? PET_TAP_CLIPS : undefined}
                animationName={hasPartnerModel ? undefined : EGG_IDLE_ANIMATION}
                cameraOrbit={hasPartnerModel ? "25deg 82deg 75%" : EGG_CAMERA_ORBIT}
                fieldOfView={hasPartnerModel ? undefined : EGG_FIELD_OF_VIEW}
              />
            </div>
          </div>

          <span
            aria-hidden="true"
            className="absolute -right-0.5 bottom-1 flex size-[22px] items-center justify-center rounded-full border-2 border-primary bg-card"
          >
            <HeartIcon className="size-3 fill-destructive text-destructive" aria-hidden="true" />
          </span>

          {phase === "correct" && gain > 0 && (
            <span className="mv-float absolute -top-3.5 left-5 rounded-full border border-amber-accent/60 bg-amber-accent px-2.5 py-0.5 text-[13px] font-bold whitespace-nowrap text-amber-accent-foreground">
              +{gain.toLocaleString()} แต้ม
            </span>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex min-h-[34px] items-center justify-center self-stretch rounded-xl border border-primary/80 bg-primary px-3 text-[15px] font-bold text-primary-foreground shadow-xs">
            {petName}
          </div>

          <div className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-[22px] shrink-0 rounded-full border border-amber-accent/60 bg-amber-400"
            />
            <div className="h-3 flex-1 overflow-hidden rounded-full border border-border bg-muted">
              <div
                className="h-full rounded-full bg-amber-400 transition-[width] duration-500"
                style={{ width: `${barWidth}%` }}
              />
            </div>
            <span
              aria-label="คะแนนสะสม"
              className="min-w-[32px] text-right text-xs font-bold tabular-nums text-amber-accent-strong"
            >
              {score.toLocaleString()}
            </span>
          </div>

          {eggProgress !== null && (
            <div className="flex items-center gap-1.5">
              <div className="size-8 shrink-0 overflow-hidden">
                <PetModelViewer
                  src={eggModelUrl}
                  alt="ไข่ใบใหม่"
                  animationName={EGG_IDLE_ANIMATION}
                  cameraOrbit={EGG_CAMERA_ORBIT}
                  fieldOfView={EGG_FIELD_OF_VIEW}
                />
              </div>
              <div className="h-3 flex-1 overflow-hidden rounded-full border border-border bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-500"
                  style={{ width: `${eggProgress}%` }}
                />
              </div>
              <span
                aria-label="ความคืบหน้าไข่ใบใหม่"
                className="min-w-[32px] text-right text-xs font-bold tabular-nums text-primary"
              >
                {eggProgress}%
              </span>
            </div>
          )}
        </div>
      </div>

      <div
        key={phase}
        className="mv-pop relative flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-[14px] border border-border bg-muted/60 px-3 py-1.5"
      >
        <span className="text-sm leading-tight font-bold text-foreground">{bubble.title}</span>
        <span className="text-xs leading-tight text-muted-foreground">{bubble.sub}</span>
      </div>
    </div>
  );
}

export interface QuizChoiceItem {
  id: string;
  text: string;
}

function choiceTileClass(
  tintTile: string,
  state: { isCorrectChoice: boolean; isWrongPick: boolean; isPicked: boolean; faded: boolean },
): string {
  if (state.isCorrectChoice) {
    return cn(tintTile, "border-[3px] border-success shadow-sm disabled:opacity-100");
  }
  if (state.isWrongPick) {
    return cn(tintTile, "border-[3px] border-destructive shadow-sm disabled:opacity-100");
  }
  if (state.isPicked) {
    return cn(
      tintTile,
      "border-[3px] border-primary shadow-sm ring-4 ring-primary/25 disabled:opacity-100",
    );
  }
  if (state.faded) {
    return "border-2 border-border bg-card shadow-none disabled:opacity-55";
  }
  return cn(tintTile, "border-2 border-border shadow-sm hover:brightness-[0.98]");
}

export function QuizChoiceGrid({
  choices,
  selectedId,
  correctId = null,
  revealed = false,
  disabled,
  onSelect,
}: {
  choices: QuizChoiceItem[];
  selectedId: string | null;
  correctId?: string | null;
  revealed?: boolean;
  disabled: boolean;
  onSelect?: (choiceId: string) => void;
}) {
  return (
    <div className="grid flex-1 grid-cols-2 content-center gap-3">
      {choices.map((choice, i) => {
        const letter = CHOICE_STYLES[i]?.label ?? ["ก", "ข", "ค", "ง"][i] ?? String(i + 1);
        const tint = CHOICE_TINTS[i] ?? CHOICE_TINTS[0];
        const isPicked = selectedId !== null && selectedId === choice.id;
        const isCorrectChoice = revealed && correctId !== null && correctId === choice.id;
        const isWrongPick = revealed && isPicked && !isCorrectChoice;
        const faded = disabled && !isPicked && !isCorrectChoice;

        let markText: string | null = null;
        let markClass = "";
        if (isCorrectChoice) {
          markText = "ถูก";
          markClass = "bg-success text-white";
        } else if (isWrongPick) {
          markText = "ผิด";
          markClass = "bg-destructive text-white";
        } else if (isPicked) {
          markText = "เลือก";
          markClass = "bg-primary text-primary-foreground";
        }

        return (
          <Button
            key={choice.id || i}
            type="button"
            variant="link"
            disabled={disabled}
            onClick={onSelect ? () => onSelect(choice.id) : undefined}
            aria-label={`ตัวเลือก ${letter} ${choice.text}`}
            className={cn(
              "relative h-[132px] w-full flex-col items-start justify-between rounded-[22px] p-3 text-left whitespace-normal text-foreground no-underline transition-opacity hover:no-underline active:scale-[0.98] sm:h-[150px] sm:p-3.5",
              choiceTileClass(tint.tile, { isCorrectChoice, isWrongPick, isPicked, faded }),
            )}
          >
            <span className="flex w-full items-center justify-between">
              <span
                className={cn(
                  "flex size-10 items-center justify-center rounded-[14px] text-[19px] font-bold",
                  faded ? "bg-muted-foreground/45 text-white" : tint.chip,
                )}
              >
                {letter}
              </span>
              {markText && (
                <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-bold", markClass)}>
                  {markText}
                </span>
              )}
            </span>

            <span className="line-clamp-2 w-full text-left text-[15px] leading-snug font-bold break-words sm:text-base">
              {choice.text}
            </span>
          </Button>
        );
      })}
    </div>
  );
}
