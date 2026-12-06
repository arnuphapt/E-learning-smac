"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeftIcon, HeartIcon, SparklesIcon } from "lucide-react";
import {
  EGG_IDLE_ANIMATION,
  PET_TAP_CLIPS,
  PetModelViewer,
} from "@/components/live/companion-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { petAssetUrl } from "@/lib/pet-asset-path";
import type { PetItem } from "@/lib/pets";
import { cn } from "@/lib/utils";

const TAPS_TO_HATCH = 3;
const BURST_DURATION_MS = 800;
const HATCH_EGG_ORBIT = "0deg 78deg 5.6m";
const HATCH_EGG_MAX_ORBIT = "Infinity 180deg 20m";
const HATCH_EGG_TARGET = "0m 0.45m 0m";
const HATCH_EGG_FOV = "35deg";
const HATCH_EGG_MIN_FOV = "10deg";
const HATCH_EGG_MAX_FOV = "120deg";
const EGG_WORLD_HEIGHT_M = 0.898;
const EGG_CAMERA_RADIUS_M = 5.6;

type FovViewer = HTMLElement & {
  loaded?: boolean;
  getIdealAspect?: () => number;
  fieldOfView?: string;
  jumpCameraToGoal?: () => void;
};

function applyCompensatedFov(el: FovViewer) {
  const rect = el.getBoundingClientRect();
  const ideal = el.getIdealAspect?.() ?? 0;
  if (!rect.width || !rect.height || !ideal) return;
  const targetEggPx = window.innerWidth < 640 ? 180 : 88;
  const tanHalfEffective = (EGG_WORLD_HEIGHT_M * rect.height) / (2 * EGG_CAMERA_RADIUS_M * targetEggPx);
  const factor = Math.max(1, ideal / (rect.width / rect.height));
  const reqRad = 2 * Math.atan(tanHalfEffective / factor);
  el.fieldOfView = `${((reqRad * 180) / Math.PI).toFixed(4)}deg`;
  el.jumpCameraToGoal?.();
}
const EGG_TITLES = ["ไข่กำลังขยับ...", "มีรอยร้าวแล้ว!", "อีกนิดเดียว!"] as const;

function eggAnimationName(bursting: boolean, taps: number): string {
  if (bursting) return "Fx_LumiEgg_Boom_2";
  if (taps === 0) return EGG_IDLE_ANIMATION;
  if (taps === 1) return "Shake";
  return "Shake02";
}

export function HatchScene({
  eggId,
  totalPetsBefore,
  onBack,
  onError,
  onHatched,
  onHatchStart,
}: {
  eggId: string;
  totalPetsBefore: number;
  onBack: () => void;
  onError: (message: string) => void;
  onHatched: () => void;
  onHatchStart?: () => void;
}) {
  const [taps, setTaps] = useState(0);
  const [hatching, setHatching] = useState(false);
  const [bursting, setBursting] = useState(false);
  const [crackReady, setCrackReady] = useState(false);
  const [burstDone, setBurstDone] = useState(false);
  const [pendingPet, setPendingPet] = useState<PetItem | null>(null);
  const [hatchedPet, setHatchedPet] = useState<PetItem | null>(null);
  const [isPartner, setIsPartner] = useState(false);
  const [settingPartner, setSettingPartner] = useState(false);
  const [partnerError, setPartnerError] = useState("");
  const mountedRef = useRef(true);
  const tapBtnRef = useRef<HTMLButtonElement | null>(null);
  const viewerStageRef = useRef<HTMLDivElement | null>(null);
  const crackWrapRef = useRef<HTMLDivElement | null>(null);
  const [stageBox, setStageBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reveal only when BOTH the burst animation has finished (or reduced-motion skipped it) and the API returned.
  if (pendingPet && burstDone && !hatchedPet) {
    setHatchedPet(pendingPet);
    setIsPartner(pendingPet.isPartner);
    setBursting(false);
    setCrackReady(false);
    setHatching(false);
  }

  useEffect(() => {
    if (!bursting || burstDone) return;
    const delay = crackReady ? BURST_DURATION_MS : BURST_DURATION_MS + 1000;
    const t = setTimeout(() => setBurstDone(true), delay);
    return () => clearTimeout(t);
  }, [bursting, crackReady, burstDone]);

  useEffect(() => {
    if (!bursting) return;
    const mv = crackWrapRef.current?.querySelector("model-viewer") as
      | (HTMLElement & { loaded?: boolean })
      | null;
    if (!mv) return;
    const onLoad = () => setCrackReady(true);
    if (mv.loaded) {
      const t = setTimeout(onLoad, 0);
      return () => clearTimeout(t);
    }
    mv.addEventListener("load", onLoad);
    return () => mv.removeEventListener("load", onLoad);
  }, [bursting]);

  useEffect(() => {
    if (hatchedPet) return;
    const updateBox = () => {
      const btn = tapBtnRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const halfW = Math.ceil(Math.max(cx, window.innerWidth - cx));
      const halfH = Math.ceil(Math.max(cy, window.innerHeight - cy));
      setStageBox((prev) =>
        prev &&
        prev.left === cx - halfW &&
        prev.top === cy - halfH &&
        prev.width === halfW * 2 &&
        prev.height === halfH * 2
          ? prev
          : {
              left: cx - halfW,
              top: cy - halfH,
              width: halfW * 2,
              height: halfH * 2,
            },
      );
    };
    const t = setTimeout(updateBox, 0);
    window.addEventListener("resize", updateBox);
    window.addEventListener("scroll", updateBox, { passive: true, capture: true });
    const ro = new ResizeObserver(updateBox);
    for (let el: HTMLElement | null = tapBtnRef.current; el; el = el.parentElement) {
      ro.observe(el);
    }
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", updateBox);
      window.removeEventListener("scroll", updateBox, true);
      ro.disconnect();
    };
  }, [hatchedPet]);

  useEffect(() => {
    const stage = viewerStageRef.current;
    if (!stage || hatchedPet) return;
    const viewers = Array.from(stage.querySelectorAll("model-viewer")) as FovViewer[];
    let rafId = 0;
    const syncAll = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        for (const mv of viewers) {
          if (mv.loaded) applyCompensatedFov(mv);
        }
      });
    };
    const onViewerLoad = (e: Event) => applyCompensatedFov(e.currentTarget as FovViewer);
    for (const mv of viewers) {
      mv.addEventListener("load", onViewerLoad);
      if (mv.loaded) applyCompensatedFov(mv);
    }
    const ro = new ResizeObserver(syncAll);
    ro.observe(stage);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      for (const mv of viewers) {
        mv.removeEventListener("load", onViewerLoad);
      }
    };
  }, [bursting, hatchedPet, stageBox]);

  useEffect(() => {
    if (taps < 1 || bursting || hatchedPet) return;
    void fetch(petAssetUrl("pets/fx/egg-crack.glb")).catch(() => {});
  }, [taps, bursting, hatchedPet]);

  async function handleTap() {
    if (hatching || bursting || hatchedPet) return;
    const nextTaps = taps + 1;
    setTaps(nextTaps);
    if (nextTaps < TAPS_TO_HATCH) return;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setHatching(true);
    setPendingPet(null);
    if (reduceMotion) {
      setBursting(false);
      setCrackReady(false);
      setBurstDone(true);
    } else {
      setBursting(true);
      setCrackReady(false);
      setBurstDone(false);
    }

    onHatchStart?.();
    try {
      const res = await fetch(`/api/pets/${eggId}/hatch`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { pet?: PetItem; error?: string };
      if (!res.ok || !data.pet) {
        if (!mountedRef.current) return;
        setBursting(false);
        setCrackReady(false);
        setBurstDone(false);
        setPendingPet(null);
        setHatching(false);
        onError(data.error || "ไม่สามารถฟักไข่ได้");
        return;
      }
      if (mountedRef.current) {
        setPendingPet(data.pet);
      }
      onHatched();
    } catch {
      if (!mountedRef.current) return;
      setBursting(false);
      setCrackReady(false);
      setBurstDone(false);
      setPendingPet(null);
      setHatching(false);
      onError("เชื่อมต่อขัดข้อง กรุณาลองใหม่อีกครั้ง");
    }
  }

  async function handleSetPartner() {
    if (!hatchedPet || isPartner || settingPartner) return;
    setPartnerError("");
    setSettingPartner(true);
    try {
      const res = await fetch(`/api/pets/${hatchedPet.id}/partner`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setPartnerError(data.error || "ไม่สามารถตั้งคู่หูได้");
        return;
      }
      setIsPartner(true);
      onHatched();
    } catch {
      setPartnerError("เชื่อมต่อขัดข้อง กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSettingPartner(false);
    }
  }

  const isReveal = hatchedPet !== null;
  const remainingTaps = Math.max(0, TAPS_TO_HATCH - taps);
  const eggTitle = EGG_TITLES[Math.min(taps, EGG_TITLES.length - 1)];

  return (
    <div className="relative flex min-h-[calc(100dvh-7.5rem)] flex-col justify-between py-1 sm:min-h-0">
      <div className="relative z-20 flex items-center justify-between">
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={onBack}
          aria-label="กลับหน้าฟักไข่"
          className="size-11 rounded-[14px]"
        >
          <ChevronLeftIcon className="size-5" aria-hidden="true" />
        </Button>
        <span className="text-[15px] font-semibold text-muted-foreground">
          {isReveal ? "ฟักสำเร็จ" : "กำลังฟักไข่"}
        </span>
        <div className="size-11" aria-hidden="true" />
      </div>

      <div className="relative flex flex-1 items-center justify-center py-2">
        <div
          aria-hidden="true"
          className="absolute size-[290px] rounded-full bg-primary-soft sm:size-[340px]"
        />
        <div
          aria-hidden="true"
          className="absolute size-[210px] rounded-full bg-primary/15 sm:size-[250px]"
        />

        {!isReveal && (
          <div
            ref={viewerStageRef}
            aria-hidden="true"
            className="pointer-events-none fixed z-10"
            style={
              stageBox
                ? {
                    left: stageBox.left,
                    top: stageBox.top,
                    width: stageBox.width,
                    height: stageBox.height,
                  }
                : { inset: 0 }
            }
          >
            <div className={cn("absolute inset-0", bursting && crackReady && "opacity-0")}>
              <PetModelViewer
                src={petAssetUrl("pets/egg.glb")}
                alt="ไข่กำลังฟัก"
                animationName={eggAnimationName(false, taps)}
                cameraOrbit={HATCH_EGG_ORBIT}
                maxCameraOrbit={HATCH_EGG_MAX_ORBIT}
                cameraTarget={HATCH_EGG_TARGET}
                fieldOfView={HATCH_EGG_FOV}
                minFieldOfView={HATCH_EGG_MIN_FOV}
                maxFieldOfView={HATCH_EGG_MAX_FOV}
              />
            </div>

            {bursting && (
              <div
                ref={crackWrapRef}
                className={cn("absolute inset-0", crackReady ? "opacity-100" : "opacity-0")}
              >
                <PetModelViewer
                  src={petAssetUrl("pets/fx/egg-crack.glb")}
                  alt="ไข่กำลังฟัก"
                  animationName={eggAnimationName(true, taps)}
                  repetitions={1}
                  onFinished={() => setBurstDone(true)}
                  cameraOrbit={HATCH_EGG_ORBIT}
                  maxCameraOrbit={HATCH_EGG_MAX_ORBIT}
                  cameraTarget={HATCH_EGG_TARGET}
                  fieldOfView={HATCH_EGG_FOV}
                  minFieldOfView={HATCH_EGG_MIN_FOV}
                  maxFieldOfView={HATCH_EGG_MAX_FOV}
                />
              </div>
            )}
          </div>
        )}

        {!isReveal ? (
          <Button
            ref={tapBtnRef}
            type="button"
            variant="link"
            disabled={hatching || bursting}
            onClick={handleTap}
            aria-label="แตะไข่"
            className="relative z-20 size-[176px] bg-transparent p-0 no-underline hover:no-underline active:scale-[0.97] sm:size-[200px]"
          />
        ) : (
          <div className="relative z-10 flex w-full flex-col items-center">
            <div className="h-[230px] w-full sm:h-[280px]">
              <PetModelViewer
                src={hatchedPet.modelUrl}
                alt={`${hatchedPet.name} ตัวที่เพิ่งฟัก โมเดล 3D หมุนดูได้`}
                interactive
                tapClips={PET_TAP_CLIPS}
                cameraOrbit="20deg 78deg auto"
                shadowIntensity="1"
                shadowSoftness="1"
              />
            </div>
          </div>
        )}
      </div>

      {!isReveal ? (
        <div className="relative z-10 flex flex-col items-center gap-3 pb-2">
          <p className="text-xl font-bold text-foreground">{eggTitle}</p>
          <div className="flex gap-2" aria-hidden="true">
            {[1, 2, 3].map((step) => (
              <span
                key={step}
                className={cn(
                  "size-3 rounded-full border-2 border-amber-accent-strong",
                  taps >= step ? "bg-amber-400" : "bg-card",
                )}
              />
            ))}
          </div>
          <p className="text-[13px] text-muted-foreground">
            {hatching ? "กำลังฟักไข่…" : `แตะไข่อีก ${remainingTaps} ครั้ง`}
          </p>
        </div>
      ) : (
        <div className="relative z-10 flex flex-col gap-3">
          <div className="flex flex-col items-center gap-1 text-center">
            <div className="flex items-center gap-1.5">
              <Badge
                variant="outline"
                className="rounded-full border border-amber-accent/40 bg-amber-accent-soft px-3 py-0.5 text-xs font-bold text-amber-accent-strong"
              >
                ตัวใหม่!
              </Badge>
              {hatchedPet.tier === "rare" && (
                <Badge className="gap-1 rounded-full bg-amber-accent px-3 py-0.5 text-xs font-bold text-amber-accent-foreground">
                  <SparklesIcon className="size-3" aria-hidden="true" />
                  หายาก
                </Badge>
              )}
              {hatchedPet.tier === "legendary" && (
                <Badge className="gap-1 rounded-full bg-violet-600 px-3 py-0.5 text-xs font-bold text-white">
                  <SparklesIcon className="size-3" aria-hidden="true" />
                  ตำนาน
                </Badge>
              )}
            </div>
            <h2 className="text-2xl font-bold text-foreground sm:text-[28px]">
              ได้ {hatchedPet.name}
            </h2>
            <p className="text-sm text-muted-foreground">
              ตัวที่ {totalPetsBefore + 1} ในคลังของคุณ
            </p>
          </div>

          {partnerError && (
            <p role="alert" className="text-center text-xs font-semibold text-destructive">
              {partnerError}
            </p>
          )}

          <Button
            type="button"
            disabled={isPartner || settingPartner}
            onClick={handleSetPartner}
            className={cn(
              "min-h-[52px] w-full rounded-[18px] border-2 text-base font-bold",
              isPartner
                ? "border-primary/30 bg-primary-soft text-primary-soft-foreground shadow-xs disabled:opacity-100"
                : "border-primary bg-primary text-primary-foreground shadow-sm hover:bg-primary/95",
            )}
          >
            <HeartIcon
              className={cn("size-5", isPartner && "fill-current")}
              aria-hidden="true"
            />
            {isPartner ? "เป็นคู่หูใน quiz แล้ว" : settingPartner ? "กำลังตั้งค่า…" : "ตั้งเป็นคู่หูใน quiz"}
          </Button>

          <div className="flex gap-2.5">
            <Button
              asChild
              variant="outline"
              className="min-h-[48px] flex-1 rounded-2xl text-[15px] font-semibold"
            >
              <Link href="/s/pets/collection">ดูในคลังสัตว์</Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onBack}
              className="min-h-[48px] flex-1 rounded-2xl text-[15px] font-semibold"
            >
              กลับหน้าฟักไข่
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
