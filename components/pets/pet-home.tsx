"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRightIcon, EggIcon, Gamepad2Icon, HeartIcon, LayoutGridIcon } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/states";
import {
  EGG_CAMERA_ORBIT,
  EGG_FIELD_OF_VIEW,
  EGG_IDLE_ANIMATION,
  PET_TAP_CLIPS,
  PetModelViewer,
} from "@/components/live/companion-card";
import { Button } from "@/components/ui/button";
import { formatPetDate, petAssetUrl } from "@/lib/pet-asset-path";
import type { PetMe } from "@/lib/pets";
import { cn } from "@/lib/utils";
import { HatchScene } from "./hatch-scene";

export function PetHome() {
  const [data, setData] = useState<PetMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [buying, setBuying] = useState(false);
  const [actionError, setActionError] = useState("");
  const [hatchingEggId, setHatchingEggId] = useState<string | null>(null);
  const [hatchingPetsBefore, setHatchingPetsBefore] = useState(0);

  const loadMe = useCallback(async () => {
    try {
      const res = await fetch("/api/pets/me", { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as PetMe & { error?: string };
      if (!res.ok) {
        setLoadError(body.error || "ไม่สามารถโหลดข้อมูลสัตว์เลี้ยงได้");
        return;
      }
      setLoadError("");
      setData(body);
    } catch {
      setLoadError("เชื่อมต่อขัดข้อง กรุณาลองใหม่อีกครั้ง");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadMe(), 0);
    return () => clearTimeout(t);
  }, [loadMe]);

  async function handleBuyEgg() {
    if (!data || buying) return;
    setActionError("");
    setBuying(true);
    try {
      const res = await fetch("/api/pets/egg", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok) {
        setActionError(body.error || "ไม่สามารถสุ่มไข่ได้");
        return;
      }
      await loadMe();
    } catch {
      setActionError("เชื่อมต่อขัดข้อง กรุณาลองใหม่อีกครั้ง");
    } finally {
      setBuying(false);
    }
  }

  if (loading) return <LoadingState label="กำลังโหลดข้อมูลฟักไข่…" />;
  if (loadError || !data) {
    return (
      <ErrorState
        description={loadError || "ไม่พบข้อมูล"}
        onRetry={() => {
          setLoading(true);
          void loadMe();
        }}
      />
    );
  }

  if (hatchingEggId) {
    return (
      <HatchScene
        eggId={hatchingEggId}
        totalPetsBefore={hatchingPetsBefore}
        onBack={() => {
          setHatchingEggId(null);
          void loadMe();
        }}
        onError={(msg) => {
          setHatchingEggId(null);
          setActionError(msg);
          void loadMe();
        }}
        onHatched={() => {
          void loadMe();
        }}
      />
    );
  }

  const { balance, eggPrice, egg, partner, pets, lastGrant } = data;
  const neverJoined = !partner && !egg && pets.length === 0;

  if (neverJoined) {
    return (
      <EmptyState
        icon={<EggIcon />}
        title="ยังไม่มีไข่หรือคู่หู"
        description="เข้าร่วมเล่นควิซสดครั้งแรกเพื่อรับไข่ใบแรกฟรี แล้วกลับมาฟักได้ที่นี่"
        action={
          <Button asChild>
            <Link href="/s/live">
              <Gamepad2Icon className="size-4" aria-hidden="true" />
              ไปหน้าควิซสด
            </Link>
          </Button>
        }
      />
    );
  }

  const canRoll = balance >= eggPrice && !egg && !buying;
  const pct = Math.max(0, Math.min(100, Math.round((balance / Math.max(1, eggPrice)) * 100)));
  let hint: string;
  if (egg) hint = "ฟักไข่ใบนี้ก่อน แล้วค่อยสุ่มใบต่อไป";
  else if (balance >= eggPrice) hint = "แต้มพอแล้ว กดสุ่มได้เลย";
  else hint = `ขาดอีก ${(eggPrice - balance).toLocaleString()} แต้ม เล่น quiz เพิ่มอีกนิด`;

  const partnerIdx = partner ? pets.findIndex((p) => p.id === partner.id) : -1;
  const partnerPet = partnerIdx >= 0 ? pets[partnerIdx] : undefined;
  const partnerIndex = partnerIdx >= 0 ? partnerIdx + 1 : 1;

  return (
    <div className="flex flex-col gap-3">
      {/* Header + Wallet pill */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="text-2xl leading-tight font-bold text-foreground">ฟักไข่</h1>
          <p className="text-xs text-muted-foreground">สะสมแต้มจาก quiz ไว้สุ่มไข่ใบใหม่</p>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-amber-accent/40 bg-amber-accent-soft py-1.5 pr-3.5 pl-2.5 text-amber-accent-strong shadow-xs">
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="2" className="fill-amber-400 text-amber-accent-strong" />
            <path
              d="M12 7.5v9M9.5 9.5h3.75a1.75 1.75 0 0 1 0 3.5h-2.5a1.75 1.75 0 0 0 0 3.5H14.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
          <span className="text-base font-bold tabular-nums">
            {balance.toLocaleString()}
          </span>
          <span className="text-xs font-semibold">แต้ม</span>
        </div>
      </div>

      {/* Partner card (or first egg preview if no partner yet) */}
      <div className="relative flex flex-col gap-1 rounded-[28px] border-2 border-amber-accent/45 bg-card px-4 pt-2.5 pb-3.5 text-card-foreground shadow-sm">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-1 text-xs font-semibold text-primary-soft-foreground">
            <HeartIcon className="size-3.5 fill-primary text-primary" aria-hidden="true" />
            {partner ? "คู่หูใน quiz" : "ไข่ใบแรกของคุณ"}
          </span>
          {partner && (
            <Link
              href="/s/pets/collection"
              className="inline-flex min-h-9 items-center text-[13px] font-semibold text-primary hover:underline"
            >
              เปลี่ยนคู่หู
            </Link>
          )}
        </div>

        <div className="h-[188px] w-full sm:h-[220px]">
          {partner ? (
            <PetModelViewer
              src={partner.modelUrl}
              alt={`${partner.name} โมเดล 3D หมุนดูได้`}
              interactive
              tapClips={PET_TAP_CLIPS}
              cameraOrbit="25deg 75deg auto"
              shadowIntensity="0.8"
              shadowSoftness="1"
            />
          ) : (
            <PetModelViewer
              src={petAssetUrl("pets/egg.glb")}
              alt="ไข่ใบแรก โมเดล 3D หมุนดูได้"
              interactive
              animationName={EGG_IDLE_ANIMATION}
              cameraOrbit={EGG_CAMERA_ORBIT}
              fieldOfView={EGG_FIELD_OF_VIEW}
              shadowIntensity="0.8"
              shadowSoftness="1"
            />
          )}
        </div>

        <div className="flex items-end justify-between gap-2">
          <div className="flex flex-col">
            <span className="text-lg leading-tight font-bold text-foreground sm:text-xl">
              {partner ? partner.name : "ไข่รอฟัก"}
            </span>
            <span className="text-xs text-muted-foreground">
              {partner
                ? `${partnerPet?.hatchedAt ? `ฟักเมื่อ ${formatPetDate(partnerPet.hatchedAt)} · ` : ""}ตัวที่ ${partnerIndex} ในคลัง`
                : "แตะการ์ดด้านล่างเพื่อฟักคู่หูตัวแรก"}
            </span>
          </div>
          <span className="shrink-0 rounded-[10px] bg-primary-soft px-2 py-1 text-xs font-semibold text-primary-soft-foreground">
            ลากเพื่อหมุน
          </span>
        </div>
      </div>

      {/* Egg card */}
      <div className="flex min-h-[112px] items-center gap-3.5 rounded-[24px] border border-border bg-card p-3.5 text-card-foreground">
        {egg ? (
          <Button
            type="button"
            variant="link"
            onClick={() => {
              setActionError("");
              setHatchingPetsBefore(pets.length);
              setHatchingEggId(egg.id);
            }}
            aria-label="แตะไข่เพื่อฟัก"
            className="h-auto w-full justify-start gap-3.5 p-0 text-left whitespace-normal text-foreground no-underline hover:no-underline"
          >
            <div className="flex h-[92px] w-[84px] shrink-0 items-center justify-center rounded-[18px] bg-amber-accent-soft p-1.5">
              <div className="size-full">
                <PetModelViewer
                  src={petAssetUrl("pets/egg.glb")}
                  alt="ไข่รอฟัก"
                  animationName={EGG_IDLE_ANIMATION}
                  cameraOrbit={EGG_CAMERA_ORBIT}
                  fieldOfView={EGG_FIELD_OF_VIEW}
                />
              </div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-base font-bold text-foreground">ไข่ใบใหม่มาแล้ว</span>
              <span className="text-xs leading-snug text-muted-foreground">
                แตะไข่เพื่อฟัก ลุ้นว่าจะได้ใครมาเป็นคู่หู
              </span>
              <span className="mt-1 inline-flex items-center gap-0.5 text-[13px] font-bold text-primary">
                แตะเพื่อฟัก
                <ChevronRightIcon className="size-3.5" aria-hidden="true" />
              </span>
            </div>
          </Button>
        ) : (
          <>
            <div className="flex h-[92px] w-[84px] shrink-0 items-center justify-center rounded-[18px] border-2 border-dashed border-border">
              <svg width="36" height="44" viewBox="0 0 40 48" aria-hidden="true" className="text-muted-foreground/50">
                <path
                  d="M20 3C10 3 4 18 4 28a16 16 0 0 0 32 0C36 18 30 3 20 3z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeDasharray="5 4"
                />
              </svg>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-base font-bold text-foreground">ยังไม่มีไข่รอฟัก</span>
              <span className="text-xs leading-snug text-muted-foreground">
                เล่น quiz เก็บแต้มให้ครบ แล้วสุ่มไข่ใบใหม่ได้เลย
              </span>
            </div>
          </>
        )}
      </div>

      {/* Buy egg button + progress bar */}
      <div className="flex flex-col gap-1.5">
        <Button
          type="button"
          disabled={!canRoll}
          onClick={handleBuyEgg}
          className={cn(
            "min-h-[58px] w-full gap-3 rounded-[20px] border-2 text-left",
            canRoll
              ? "border-amber-accent bg-amber-accent text-amber-accent-foreground shadow-sm hover:bg-amber-accent/90"
              : "border-border bg-muted text-muted-foreground shadow-none disabled:opacity-80",
          )}
        >
          <EggIcon className="size-6 shrink-0" aria-hidden="true" />
          <span className="flex flex-col items-start leading-tight">
            <span className="text-[17px] font-bold">
              {buying ? "กำลังสุ่มไข่…" : "สุ่มไข่ใบใหม่"}
            </span>
            <span className="text-xs font-semibold opacity-95">
              ใช้ {eggPrice.toLocaleString()} แต้ม
            </span>
          </span>
        </Button>

        <div className="flex flex-col gap-1 px-1">
          <div className="h-2.5 overflow-hidden rounded-full bg-border">
            <div
              className="h-full rounded-full bg-amber-400 transition-[width] duration-500"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-xs text-muted-foreground">{hint}</span>
          {actionError && (
            <span role="alert" className="text-xs font-semibold text-destructive">
              {actionError}
            </span>
          )}
        </div>
      </div>

      {/* Bottom links */}
      <div className="flex gap-2.5">
        <Button
          asChild
          variant="outline"
          className="min-h-[48px] flex-1 rounded-2xl text-[15px] font-semibold"
        >
          <Link href="/s/pets/collection">
            <LayoutGridIcon className="size-5 text-primary" aria-hidden="true" />
            คลังสัตว์ <span className="font-medium text-muted-foreground">({pets.length})</span>
          </Link>
        </Button>
        {lastGrant && (
          <div className="flex min-h-[48px] flex-1 items-center justify-center rounded-2xl bg-primary-soft px-2.5 text-center text-[13px] font-semibold text-primary-soft-foreground">
            +{lastGrant.points.toLocaleString()} แต้มจาก quiz ล่าสุด
          </div>
        )}
      </div>
    </div>
  );
}
