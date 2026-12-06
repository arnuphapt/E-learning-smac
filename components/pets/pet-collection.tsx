"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeftIcon, EggIcon, HeartIcon, SparklesIcon, TrendingUpIcon } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/states";
import { PET_TAP_CLIPS, PetModelViewer } from "@/components/live/companion-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatPetDate } from "@/lib/pet-asset-path";
import type { PetItem, PetMe } from "@/lib/pets";
import { cn } from "@/lib/utils";

function PetThumb({ pet }: { pet: PetItem }) {
  const [failed, setFailed] = useState(false);

  if (failed || !pet.thumbUrl) {
    return (
      <div
        aria-hidden="true"
        className="flex size-16 items-center justify-center rounded-2xl bg-primary-soft text-lg font-bold text-primary-soft-foreground"
      >
        {pet.name.slice(0, 1) || "?"}
      </div>
    );
  }

  return (
    // Plain <img> per tile (never 3D model-viewer in grid) with error fallback
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={pet.thumbUrl}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="size-[72px] object-contain"
    />
  );
}

export function PetCollection() {
  const [data, setData] = useState<PetMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [settingPartner, setSettingPartner] = useState(false);
  const [partnerError, setPartnerError] = useState("");
  const [confirmEvolve, setConfirmEvolve] = useState(false);
  const [evolving, setEvolving] = useState(false);
  const [evolveError, setEvolveError] = useState("");

  const loadMe = useCallback(async () => {
    try {
      const res = await fetch("/api/pets/me", { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as PetMe & { error?: string };
      if (!res.ok) {
        setLoadError(body.error || "ไม่สามารถโหลดคลังสัตว์ได้");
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

  async function handleSetPartner(petId: string) {
    if (settingPartner) return;
    setPartnerError("");
    setSettingPartner(true);
    try {
      const res = await fetch(`/api/pets/${petId}/partner`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setPartnerError(body.error || "ไม่สามารถตั้งคู่หูได้");
        return;
      }
      await loadMe();
    } catch {
      setPartnerError("เชื่อมต่อขัดข้อง กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSettingPartner(false);
    }
  }

  async function handleEvolve(petId: string) {
    if (evolving) return;
    setEvolveError("");
    setEvolving(true);
    try {
      const res = await fetch(`/api/pets/${petId}/evolve`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setEvolveError(body.error || "ไม่สามารถวิวัฒนาการได้");
        return;
      }
      setConfirmEvolve(false);
      await loadMe();
    } catch {
      setEvolveError("เชื่อมต่อขัดข้อง กรุณาลองใหม่อีกครั้ง");
    } finally {
      setEvolving(false);
    }
  }

  if (loading) return <LoadingState label="กำลังโหลดคลังสัตว์…" />;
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

  const { pets, partner, locked, balance } = data;

  if (pets.length === 0) {
    return (
      <EmptyState
        icon={<EggIcon />}
        title="ยังไม่มีสัตว์ในคลัง"
        description="กลับไปที่หน้าฟักไข่เพื่อฟักไข่ใบแรกของคุณ"
        action={
          <Button asChild>
            <Link href="/s/pets">กลับหน้าฟักไข่</Link>
          </Button>
        }
      />
    );
  }

  const selected =
    pets.find((p) => p.id === selectedId) ??
    (partner ? pets.find((p) => p.id === partner.id) : undefined) ??
    pets[0];

  return (
    <div className="flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button
          asChild
          variant="outline"
          size="icon"
          aria-label="กลับหน้าฟักไข่"
          className="size-11 shrink-0 rounded-[14px]"
        >
          <Link href="/s/pets">
            <ChevronLeftIcon className="size-5" aria-hidden="true" />
          </Link>
        </Button>
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="text-2xl leading-tight font-bold text-foreground">คลังสัตว์</h1>
          <span className="text-[13px] text-muted-foreground">
            ฟักแล้ว {pets.length} ตัว · ยังรอให้เจออีกเพียบ
          </span>
        </div>
      </div>

      {/* Selected pet 3D preview card */}
      <div className="flex flex-col gap-2 rounded-[28px] border-2 border-amber-accent/45 bg-card px-4 pt-3 pb-4 text-card-foreground shadow-sm">
        <div className="h-[180px] w-full sm:h-[210px]">
          <PetModelViewer
            src={selected.modelUrl}
            alt={`${selected.name} โมเดล 3D หมุนดูได้`}
            interactive
            tapClips={PET_TAP_CLIPS}
            cameraOrbit="-25deg 75deg auto"
            shadowIntensity="0.8"
            shadowSoftness="1"
          />
        </div>

        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-col">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[19px] leading-tight font-bold text-foreground">
                {selected.name}
              </span>
              {selected.tier === "rare" && (
                <Badge className="shrink-0 gap-1 rounded-full bg-amber-accent px-2 py-0.5 text-[11px] font-bold text-amber-accent-foreground">
                  <SparklesIcon className="size-3" aria-hidden="true" />
                  หายาก
                </Badge>
              )}
              {selected.tier === "legendary" && (
                <Badge className="shrink-0 gap-1 rounded-full bg-violet-600 px-2 py-0.5 text-[11px] font-bold text-white">
                  <SparklesIcon className="size-3" aria-hidden="true" />
                  ตำนาน
                </Badge>
              )}
            </div>
            <span className="text-xs text-muted-foreground">
              {selected.hatchedAt ? `ฟักเมื่อ ${formatPetDate(selected.hatchedAt)}` : ""}
            </span>
          </div>

          {selected.isPartner ? (
            <span className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-[14px] bg-primary-soft px-3 text-[13px] font-bold text-primary-soft-foreground">
              <HeartIcon className="size-3.5 fill-primary text-primary" aria-hidden="true" />
              คู่หูใน quiz
            </span>
          ) : (
            <Button
              type="button"
              disabled={settingPartner}
              onClick={() => handleSetPartner(selected.id)}
              className="min-h-11 shrink-0 rounded-[14px] px-3.5 text-sm font-bold shadow-xs"
            >
              {settingPartner ? "กำลังตั้งค่า…" : "ตั้งเป็นคู่หู"}
            </Button>
          )}
        </div>

        {partnerError && (
          <p role="alert" className="text-xs font-semibold text-destructive">
            {partnerError}
          </p>
        )}

        {selected.evolution && (
          <div className="flex flex-col gap-1">
            <Button
              type="button"
              variant="outline"
              disabled={balance < selected.evolution.price}
              onClick={() => {
                setEvolveError("");
                setConfirmEvolve(true);
              }}
              className="min-h-11 w-full rounded-[14px] text-sm font-bold"
            >
              <TrendingUpIcon className="size-4" aria-hidden="true" />
              วิวัฒนาการ → {selected.evolution.toName} · {selected.evolution.price.toLocaleString()} แต้ม
            </Button>
            {balance < selected.evolution.price && (
              <span className="text-xs text-muted-foreground">
                ขาดอีก {(selected.evolution.price - balance).toLocaleString()} แต้ม
              </span>
            )}
          </div>
        )}
      </div>

      {/* Grid header */}
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-foreground">สัตว์ทั้งหมด</h2>
        <Link
          href="/s/pets"
          className="inline-flex min-h-10 items-center text-[13px] font-semibold text-primary hover:underline"
        >
          สุ่มไข่เพิ่ม
        </Link>
      </div>

      {/* Owned + Locked grid */}
      <div className="grid grid-cols-3 gap-2.5">
        {pets.map((pet) => {
          const isSelected = pet.id === selected.id;
          const dateLabel = pet.hatchedAt ? ` ฟักเมื่อ ${formatPetDate(pet.hatchedAt)}` : "";
          return (
            <Button
              key={pet.id}
              type="button"
              variant="link"
              onClick={() => {
                setPartnerError("");
                setEvolveError("");
                setSelectedId(pet.id);
              }}
              aria-label={`${pet.name}${dateLabel}`}
              aria-pressed={isSelected}
              className={cn(
                "relative h-[116px] w-full flex-col items-center justify-center gap-1 rounded-[18px] bg-card p-1.5 whitespace-normal text-card-foreground no-underline hover:no-underline",
                isSelected
                  ? "border-[3px] border-primary shadow-sm"
                  : "border-2 border-border shadow-xs",
              )}
            >
              <PetThumb pet={pet} />
              <span className="line-clamp-1 w-full text-center text-xs font-semibold text-foreground">
                {pet.name}
              </span>
              {pet.isPartner && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 flex size-[22px] items-center justify-center rounded-full bg-primary text-white"
                >
                  <HeartIcon className="size-3 fill-current" aria-hidden="true" />
                </span>
              )}
            </Button>
          );
        })}

        {locked.map((l) => (
          <div
            key={`locked-${l.id}`}
            className="flex h-[116px] flex-col items-center justify-center gap-1.5 rounded-[18px] border-2 border-dashed border-border bg-muted/80"
          >
            <svg width="38" height="44" viewBox="0 0 40 48" aria-hidden="true">
              <path
                d="M20 3C10 3 4 18 4 28a16 16 0 0 0 32 0C36 18 30 3 20 3z"
                fill="currentColor"
                className="text-muted-foreground/25"
              />
              <text
                x="20"
                y="34"
                textAnchor="middle"
                fontSize="18"
                fontWeight="700"
                fill="currentColor"
                className="text-muted-foreground"
              >
                ?
              </text>
            </svg>
            <span className="line-clamp-2 px-1 text-center text-xs text-muted-foreground">
              {l.evolveFrom ? `วิวัฒนาการจาก ${l.evolveFrom}` : "ยังไม่เจอ"}
            </span>
          </div>
        ))}
      </div>

      <Dialog open={confirmEvolve} onOpenChange={(open) => !evolving && setConfirmEvolve(open)}>
        <DialogContent className="sm:max-w-md">
          {selected.evolution && (
            <>
              <DialogHeader>
                <DialogTitle>วิวัฒนาการ {selected.name}?</DialogTitle>
                <DialogDescription>
                  {selected.name} จะกลายเป็น {selected.evolution.toName} ใช้ {selected.evolution.price.toLocaleString()} แต้ม
                  (เหลือ {(balance - selected.evolution.price).toLocaleString()} แต้ม) ย้อนกลับไม่ได้
                </DialogDescription>
              </DialogHeader>
              {evolveError && (
                <p role="alert" className="text-sm font-semibold text-destructive">
                  {evolveError}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={evolving} onClick={() => setConfirmEvolve(false)}>
                  ยกเลิก
                </Button>
                <Button type="button" disabled={evolving} onClick={() => handleEvolve(selected.id)}>
                  {evolving ? "กำลังวิวัฒนาการ…" : "ยืนยัน"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
