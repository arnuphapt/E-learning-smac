"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { EggIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { petAssetUrl } from "@/lib/pet-asset-path";
import type { PetMe } from "@/lib/pets";
import { cn } from "@/lib/utils";
import { EGG_CAMERA_ORBIT, EGG_IDLE_ANIMATION, PetModelViewer, PodiumPet } from "./companion-card";

export interface PlayerEndedState {
  me?: {
    rank?: number | null;
    totalScore?: number;
  };
  playerCount: number;
  total: number;
}

const MAX_GRANT_RETRIES = 3;
const GRANT_RETRY_MS = 1500;

export function PlayerEnded({
  state,
  sessionId = "",
  guest = false,
}: {
  state: PlayerEndedState;
  sessionId?: string;
  /** No account: no wallet, no eggs. */
  guest?: boolean;
}) {
  const { me = {}, playerCount, total } = state;
  const rank = me.rank;
  const isPodium = !!rank && rank <= 3;

  const [petMe, setPetMe] = useState<PetMe | null>(null);
  const [waitingGrant, setWaitingGrant] = useState(Boolean(sessionId) && !guest);
  const [walletFailed, setWalletFailed] = useState(false);

  useEffect(() => {
    if (guest) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function fetchWallet(attempt: number) {
      try {
        const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : "";
        const res = await fetch(`/api/pets/me${qs}`, { cache: "no-store" });
        if (!res.ok) {
          if (cancelled) return;
          if (attempt < MAX_GRANT_RETRIES) {
            setWaitingGrant(true);
            timer = setTimeout(() => void fetchWallet(attempt + 1), GRANT_RETRY_MS);
          } else {
            setWalletFailed(true);
            setWaitingGrant(false);
          }
          return;
        }
        const data = (await res.json()) as PetMe;
        if (cancelled) return;

        setPetMe(data);
        setWalletFailed(false);
        const hasSessionGrant = !sessionId || data.lastGrant?.sessionId === sessionId;
        if (hasSessionGrant || attempt >= MAX_GRANT_RETRIES) {
          setWaitingGrant(false);
        } else {
          setWaitingGrant(true);
          timer = setTimeout(() => void fetchWallet(attempt + 1), GRANT_RETRY_MS);
        }
      } catch {
        if (cancelled) return;
        if (attempt < MAX_GRANT_RETRIES) {
          setWaitingGrant(true);
          timer = setTimeout(() => void fetchWallet(attempt + 1), GRANT_RETRY_MS);
        } else {
          setWalletFailed(true);
          setWaitingGrant(false);
        }
      }
    }

    void fetchWallet(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, guest]);

  const sessionGain =
    petMe?.lastGrant && (!sessionId || petMe.lastGrant.sessionId === sessionId)
      ? petMe.lastGrant.points
      : null;
  const balance = petMe?.balance ?? 0;
  const eggPrice = Math.max(1, petMe?.eggPrice ?? 200);
  const eggs = Math.floor(balance / eggPrice);
  const barPct = eggs > 0 ? 100 : Math.min(100, Math.round((balance / eggPrice) * 100));

  return (
    <div className="mx-auto flex h-full w-full max-w-lg flex-1 flex-col justify-between gap-3 py-2 text-center sm:py-4">
      <div className="flex flex-col items-center gap-1">
        <Badge className="border-transparent bg-success-soft font-bold text-success">จบการแข่งขัน</Badge>
        <h2 className="pt-1 text-2xl font-black text-foreground sm:text-3xl">สรุปผลการแข่งขัน</h2>
        <p className="text-xs text-muted-foreground sm:text-sm">
          ควิซสด {total} ข้อ · ผู้เข้าแข่งขันทั้งหมด {playerCount} คน
        </p>
      </div>

      <div className="my-auto flex flex-col gap-3">
        <Card
          className={cn(
            "gap-0 border-2 p-4 shadow-lg sm:p-6",
            isPodium && "border-amber-accent/40 bg-amber-accent-soft/40 ring-4 ring-amber-accent-soft",
          )}
        >
          <div className="mb-2 text-4xl sm:text-5xl" aria-hidden>
            {rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : "🎯"}
          </div>

          {isPodium && petMe && (
            <div className="mb-1 flex w-full justify-center overflow-x-clip">
              {petMe.partner?.modelUrl ? (
                <PodiumPet
                  src={petMe.partner.modelUrl}
                  alt={`${petMe.partner.name} คู่หูของคุณ`}
                  delayMs={300}
                  offset="160%"
                  className="size-28 sm:size-32"
                />
              ) : (
                <div className="size-28 sm:size-32">
                  <PetModelViewer
                    src={petAssetUrl("pets/egg.glb")}
                    alt="ไข่"
                    animationName={EGG_IDLE_ANIMATION}
                    cameraOrbit={EGG_CAMERA_ORBIT}
                  />
                </div>
              )}
            </div>
          )}

          <span className="block text-xs font-semibold text-muted-foreground sm:text-sm">อันดับสุดท้าย</span>
          <div className="mt-0.5 mb-1.5 text-3xl font-black text-foreground sm:text-4xl">
            {rank ? `ที่ ${rank}` : "—"}
            <span className="ml-2 text-sm font-normal text-muted-foreground">จาก {playerCount} คน</span>
          </div>

          <Separator className="my-3" />
          <span className="mb-0.5 block text-xs text-muted-foreground">คะแนนรวมทั้งหมด</span>
          <span className="font-mono text-2xl font-black text-amber-accent tabular-nums sm:text-3xl">
            {(me.totalScore || 0).toLocaleString()} <span className="text-sm font-normal text-muted-foreground">คะแนน</span>
          </span>
        </Card>

        {!walletFailed && petMe && (
          <div className="mv-pop flex flex-col gap-2.5 rounded-[22px] border-2 border-amber-accent/50 bg-card p-3.5 text-left text-card-foreground shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="2" className="fill-amber-400 text-amber-accent-strong" />
                  <path
                    d="M12 7.5v9M9.5 9.5h3.75a1.75 1.75 0 0 1 0 3.5h-2.5a1.75 1.75 0 0 0 0 3.5H14.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    className="text-amber-accent-strong"
                  />
                </svg>
                <span className="text-[15px] font-bold text-foreground">แต้มเข้ากระเป๋า</span>
              </div>

              {sessionGain !== null ? (
                <span className="rounded-full border border-amber-accent/50 bg-amber-accent px-2.5 py-0.5 text-sm font-bold text-amber-accent-foreground tabular-nums">
                  +{sessionGain.toLocaleString()}
                </span>
              ) : waitingGrant ? (
                <span className="text-xs font-medium text-muted-foreground">กำลังอัปเดต…</span>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="h-3.5 overflow-hidden rounded-full border border-border bg-muted">
                <div
                  className="h-full rounded-full bg-amber-accent motion-safe:transition-[width] motion-safe:duration-700"
                  style={{ width: `${barPct}%` }}
                />
              </div>
              <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
                <span>ในกระเป๋า {balance.toLocaleString()} แต้ม</span>
                <span>ไข่ใบละ {eggPrice.toLocaleString()} แต้ม</span>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <EggIcon className="size-5 shrink-0 text-amber-accent-strong" aria-hidden="true" />
              <span className="text-sm leading-snug font-semibold text-foreground">
                {eggs > 0
                  ? `แต้มพอสุ่มไข่ได้ ${eggs.toLocaleString()} ใบแล้ว`
                  : `ขาดอีก ${(eggPrice - balance).toLocaleString()} แต้มถึงไข่ใบใหม่`}
              </span>
            </div>
          </div>
        )}

        {!walletFailed && !petMe && waitingGrant && (
          <div className="rounded-[22px] border border-border bg-card p-3 text-xs text-muted-foreground">
            กำลังสรุปแต้มเข้ากระเป๋า…
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2.5 pt-2">
        {!walletFailed && petMe && (
          <Button
            asChild
            size="lg"
            className={cn(
              "min-h-[52px] w-full rounded-[18px] border-2 text-base font-bold",
              eggs > 0
                ? "border-amber-accent bg-amber-accent text-amber-accent-foreground shadow-sm hover:bg-amber-accent/90"
                : "border-border bg-card text-foreground shadow-xs hover:bg-accent",
            )}
          >
            <Link href="/s/pets">
              <EggIcon className="size-5" aria-hidden="true" />
              {eggs > 0 ? "ไปสุ่มไข่เลย" : "ไปดูหน้าฟักไข่"}
            </Link>
          </Button>
        )}
        <Button asChild variant="outline" size="lg" className="min-h-[48px] w-full rounded-2xl text-[15px] font-semibold">
          <Link href={guest ? "/play" : "/s/live"}>{guest ? "เข้าร่วมห้องอื่น" : "กลับหน้าหลักควิซสด"}</Link>
        </Button>
      </div>
    </div>
  );
}
