"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EggIcon, PawPrintIcon, SparklesIcon, UsersIcon } from "lucide-react";
import type { PetCatalog, PetCatalogItem } from "@/app/api/master/pets/route";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/states";
import { StatCards } from "@/components/common/stat-cards";
import { PET_TAP_CLIPS, PetModelViewer } from "@/components/live/companion-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type TierFilter = "all" | "common" | "rare" | "legendary";

const FILTERS: { value: TierFilter; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "common", label: "ทั่วไป" },
  { value: "rare", label: "หายาก" },
  { value: "legendary", label: "ตำนาน" },
];

function TierBadge({ item }: { item: PetCatalogItem }) {
  if (item.tier === "legendary") {
    return (
      <Badge className="gap-1 bg-violet-600 text-white">
        <SparklesIcon className="size-3" aria-hidden="true" />
        ตำนาน
      </Badge>
    );
  }
  return item.tier === "rare" ? (
    <Badge className="gap-1 bg-amber-accent text-amber-accent-foreground">
      <SparklesIcon className="size-3" aria-hidden="true" />
      หายาก
    </Badge>
  ) : (
    <Badge variant="secondary">ทั่วไป</Badge>
  );
}

// Grid uses the static webp thumb (never a 3D viewer per card); the viewer only mounts in the dialog.
function Thumb({ item }: { item: PetCatalogItem }) {
  const [failed, setFailed] = useState(false);
  if (failed || !item.thumbUrl) {
    return (
      <div
        aria-hidden="true"
        className="flex size-[72px] items-center justify-center rounded-2xl bg-primary-soft text-lg font-bold text-primary-soft-foreground"
      >
        {item.name.slice(0, 1) || "?"}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={item.thumbUrl}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="size-[72px] object-contain"
    />
  );
}

export function PetCatalogView() {
  const [items, setItems] = useState<PetCatalogItem[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState<TierFilter>("all");
  const [selected, setSelected] = useState<PetCatalogItem | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/master/pets", { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as Partial<PetCatalog> & { error?: string };
      if (!res.ok || !body.species) {
        setLoadError(body.error || "ไม่สามารถโหลดสารบัญสัตว์ได้");
        return;
      }
      setLoadError("");
      setItems(body.species);
    } catch {
      setLoadError("เชื่อมต่อขัดข้อง กรุณาลองใหม่อีกครั้ง");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const shown = useMemo(
    () => (items ?? []).filter((s) => filter === "all" || s.tier === filter),
    [items, filter],
  );

  if (loadError) {
    return (
      <ErrorState
        description={loadError}
        onRetry={() => {
          setLoadError("");
          void load();
        }}
      />
    );
  }
  if (!items) return <LoadingState label="กำลังโหลดสารบัญสัตว์…" />;

  return (
    <>
      <StatCards
        stats={[
          { label: "สัตว์ทั้งหมด", value: items.length, icon: <PawPrintIcon /> },
          { label: "เปิดใช้งาน", value: items.filter((s) => s.active).length, icon: <EggIcon />, tone: "success" },
          { label: "หายาก", value: items.filter((s) => s.tier === "rare").length, icon: <SparklesIcon />, tone: "warning" },
          { label: "ตำนาน", value: items.filter((s) => s.tier === "legendary").length, icon: <SparklesIcon /> },
          {
            label: "ฟักแล้ว (รวมทุกคน)",
            value: items.reduce((n, s) => n + s.hatchedCount, 0),
            icon: <UsersIcon />,
          },
        ]}
      />

      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="กรองตามระดับ">
        {FILTERS.map((f) => (
          <Button
            key={f.value}
            type="button"
            size="sm"
            variant={filter === f.value ? "default" : "outline"}
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={<PawPrintIcon />} title="ไม่พบสัตว์ในหมวดนี้" />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {shown.map((s) => (
            <Button
              key={s.id}
              type="button"
              variant="outline"
              onClick={() => setSelected(s)}
              aria-label={`ดู ${s.name}`}
              className={`h-auto flex-col gap-1.5 rounded-xl bg-card p-3 whitespace-normal text-card-foreground ${s.active ? "" : "opacity-60"}`}
            >
              <Thumb item={s} />
              <span className="line-clamp-1 w-full text-center text-sm font-semibold">{s.name}</span>
              <div className="flex flex-wrap items-center justify-center gap-1">
                <TierBadge item={s} />
                {!s.active && <Badge variant="outline">ปิดใช้งาน</Badge>}
              </div>
              <span className="text-xs text-muted-foreground">
                ขั้น {s.stage} · {s.fromEgg ? "ได้จากไข่" : "ได้จากวิวัฒนาการ"}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">ฟักแล้ว {s.hatchedCount} คน</span>
            </Button>
          ))}
        </div>
      )}

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="sm:max-w-lg">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>{selected.name}</DialogTitle>
                <DialogDescription>
                  {selected.id} · ฟักแล้ว {selected.hatchedCount} คน
                </DialogDescription>
              </DialogHeader>
              <div className="h-[300px] w-full">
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
              <div className="flex items-center gap-2">
                <TierBadge item={selected} />
                {!selected.active && <Badge variant="outline">ปิดใช้งาน</Badge>}
                <span className="text-xs text-muted-foreground">
                  ขั้น {selected.stage} · {selected.fromEgg ? "ได้จากไข่" : "ได้จากวิวัฒนาการ"}
                </span>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
