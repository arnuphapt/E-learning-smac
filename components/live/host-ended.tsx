"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CrownIcon, EggIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { petAssetUrl } from "@/lib/pet-asset-path";
import { cn } from "@/lib/utils";
import { EGG_CAMERA_ORBIT, EGG_IDLE_ANIMATION, PetModelViewer, PodiumPet } from "./companion-card";
import { getTeamStyle } from "./team-colors";

interface LeaderboardPlayer {
  userId?: string;
  name: string;
  score?: number;
  rank?: number;
}

interface TeamBoardEntry {
  id?: string;
  name: string;
  colorNo: number;
  members: number;
  score?: number;
  rank?: number;
}

export interface HostEndedState {
  id: string;
  top3?: LeaderboardPlayer[];
  top5?: LeaderboardPlayer[];
  /** userId -> partner model URL for the top 3 (host payload, ended phase). */
  podiumPartners?: Record<string, string>;
  total: number;
  playerCount: number;
  team_mode?: boolean;
  teamBoard?: TeamBoardEntry[];
}

// Podium tiers: fixed gold / silver / bronze colours (game-show identity, not theme tokens).
const PODIUM = {
  1: {
    label: "bg-amber-400 border-amber-500/40 text-amber-950",
    name: "line-clamp-2 mt-1 max-w-32 text-lg font-black break-words text-foreground sm:max-w-44 sm:text-2xl",
    score: "text-sm font-black text-amber-800 sm:text-lg",
    step: "rounded-t-3xl border-amber-400/80 bg-gradient-to-b from-amber-200 via-amber-300 to-amber-400 shadow-lg ring-4 ring-amber-400/20",
    h: "h-24 sm:h-[120px]",
    shift: "top-10 sm:top-14",
    rank: "text-3xl text-amber-950 sm:text-5xl",
    delay: 2400,
  },
  2: {
    label: "bg-slate-200 border-slate-300 text-slate-800",
    name: "line-clamp-2 mt-1 max-w-28 text-base font-bold break-words text-foreground sm:max-w-40 sm:text-xl",
    score: "text-xs font-bold text-slate-700 sm:text-base",
    step: "rounded-t-2xl border-slate-300 bg-gradient-to-b from-slate-100 via-slate-200 to-slate-300 shadow-md",
    h: "h-[72px] sm:h-[90px]",
    shift: "top-4 sm:top-[26px]",
    rank: "text-2xl text-slate-800 sm:text-4xl",
    delay: 1200,
  },
  3: {
    label: "bg-orange-700 border-orange-800 text-white",
    name: "line-clamp-2 mt-1 max-w-28 text-base font-bold break-words text-foreground sm:max-w-40 sm:text-xl",
    score: "text-xs font-bold text-orange-800 sm:text-base",
    step: "rounded-t-2xl border-orange-300 bg-gradient-to-b from-orange-100 via-orange-200 to-orange-300 shadow-md",
    h: "h-14 sm:h-16",
    shift: "top-0",
    rank: "text-xl text-orange-950 sm:text-3xl",
    delay: 0,
  },
} as const;

interface PodiumSequence {
  waitFor: boolean;
  risen: boolean;
  celebrate: boolean;
  isArrived: (key: string, url: string) => boolean;
  onReady: (key: string, url: string) => void;
  onArrived: (key: string, url: string) => void;
}

const PODIUM_RISE_MS = 900;
const PODIUM_RISE_DURATION = "duration-[900ms]";
// Failsafe: rise anyway if a model never loads (stagger 2.4s + walk 1.8s + load time fit well inside it).
const PODIUM_FAILSAFE_MS = 12000;

function PodiumPlace({
  place,
  player,
  modelUrl,
  seq,
}: {
  place: 1 | 2 | 3;
  player: LeaderboardPlayer;
  modelUrl?: string;
  seq: PodiumSequence;
}) {
  const t = PODIUM[place];
  const slotKey = player.userId || String(place);
  const arrived = !modelUrl || seq.isArrived(slotKey, modelUrl);
  return (
    <div className={cn("flex flex-1 flex-col items-center", arrived ? (seq.risen && place === 1 ? "z-20" : "z-10") : "z-0")}>
      <div
        className={cn(
          "relative flex flex-col items-center transition-[top] ease-out motion-reduce:transition-none",
          PODIUM_RISE_DURATION,
          seq.risen ? "top-0" : t.shift,
        )}
      >
        <div className="relative z-20 mb-3.5 text-center sm:mb-7">
          <span className={cn("rounded-full border px-3 py-1 text-xs font-bold shadow-xs sm:text-sm", t.label)}>อันดับ {place}</span>
          <div title={player.name} className={t.name}>
            {player.name}
          </div>
          <div className={cn("font-mono tabular-nums", t.score)}>{(player.score || 0).toLocaleString()} คะแนน</div>
        </div>
        <div className={cn("relative z-10 size-[104px] sm:size-[152px]", place === 1 && "size-32 sm:size-[168px]")}>
          {modelUrl ? (
            <PodiumPet
              key={modelUrl}
              src={modelUrl}
              alt={`คู่หูของ ${player.name}`}
              from={place === 3 ? "right" : "left"}
              delayMs={t.delay}
              waitFor={seq.waitFor}
              celebrate={seq.celebrate}
              onReady={() => seq.onReady(slotKey, modelUrl)}
              onArrived={() => seq.onArrived(slotKey, modelUrl)}
              className="size-full"
            />
          ) : (
            <PetModelViewer
              src={petAssetUrl("pets/egg.glb")}
              alt="ไข่"
              animationName={EGG_IDLE_ANIMATION}
              cameraOrbit={EGG_CAMERA_ORBIT}
            />
          )}
        </div>
      </div>
      <div className={cn("flex w-full items-end", t.h)}>
        <div
          className={cn(
            "relative flex w-full items-center justify-center border-2 border-b-0 transition-[height] ease-out motion-reduce:transition-none",
            PODIUM_RISE_DURATION,
            t.step,
            seq.risen ? t.h : "h-14 sm:h-16",
          )}
        >
          <span className={cn("leading-none font-black", t.rank)}>
            {player.rank ?? place}
          </span>
        </div>
      </div>
    </div>
  );
}

function ScoreText({ value }: { value?: number }) {
  return (
    <span className="shrink-0 font-mono text-sm font-bold text-amber-accent tabular-nums">
      {(value || 0).toLocaleString()} <span className="text-xs font-normal text-muted-foreground">คะแนน</span>
    </span>
  );
}

export function HostEnded({ state }: { state: HostEndedState }) {
  const { top3 = [], top5 = [], total, playerCount } = state;
  const [first, second, third] = top3;

  // Sequence: pets load -> walk in (3rd, 2nd, 1st) -> all arrived -> blocks rise -> everyone celebrates.
  const modelOf = (p: LeaderboardPlayer) => (p.userId ? state.podiumPartners?.[p.userId] : undefined);
  const [reduce] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [readyByKey, setReadyByKey] = useState<Record<string, string>>({});
  const [arrivedByKey, setArrivedByKey] = useState<Record<string, string>>({});
  const [failsafe, setFailsafe] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  const onReady = useCallback(
    (key: string, url: string) => setReadyByKey((prev) => (prev[key] === url ? prev : { ...prev, [key]: url })),
    [],
  );
  const onArrived = useCallback(
    (key: string, url: string) => setArrivedByKey((prev) => (prev[key] === url ? prev : { ...prev, [key]: url })),
    [],
  );
  const allReady = top3.every((p, idx) => {
    const url = modelOf(p);
    if (!url) return true;
    const key = p.userId || String(idx + 1);
    return readyByKey[key] === url;
  });
  const allArrived = top3.every((p, idx) => {
    const url = modelOf(p);
    if (!url) return true;
    const key = p.userId || String(idx + 1);
    return arrivedByKey[key] === url;
  });
  const risen = reduce || failsafe || allArrived;

  useEffect(() => {
    const t = setTimeout(() => setFailsafe(true), PODIUM_FAILSAFE_MS);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!risen) {
      const t = setTimeout(() => setCelebrate(false), 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setCelebrate(true), reduce ? 0 : PODIUM_RISE_MS);
    return () => clearTimeout(t);
  }, [risen, reduce]);

  const seq: PodiumSequence = {
    waitFor: allReady || failsafe,
    risen,
    celebrate,
    isArrived: (key, url) => arrivedByKey[key] === url || reduce,
    onReady,
    onArrived,
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-between py-4 sm:py-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <Badge className="border-transparent bg-success-soft px-4 py-1.5 text-sm font-bold text-success">จบการแข่งขันแล้ว</Badge>
        <h2 className="text-3xl font-black tracking-wide text-foreground sm:text-6xl">แท่นรับรางวัล</h2>
        <p className="text-sm text-muted-foreground sm:text-base">
          ควิซสด {total} ข้อ · ผู้เข้าแข่งขันทั้งหมด {playerCount} คน
        </p>
      </div>

      <div className="mx-auto my-2 flex w-full max-w-xl items-end justify-center gap-3 overflow-x-clip px-4 sm:gap-6">
        {second && <PodiumPlace place={2} player={second} modelUrl={modelOf(second)} seq={seq} />}
        {first && <PodiumPlace place={1} player={first} modelUrl={modelOf(first)} seq={seq} />}
        {third && <PodiumPlace place={3} player={third} modelUrl={modelOf(third)} seq={seq} />}
      </div>

      {state.team_mode && state.teamBoard ? (
        <div className="mx-auto my-6 grid w-full max-w-5xl grid-cols-1 items-start gap-6 px-4 lg:grid-cols-2">
          <Card className="gap-3 p-5">
            <h3 className="text-lg font-bold text-foreground">คะแนนเดี่ยว (Top 5)</h3>
            <div className="flex flex-col gap-2.5">
              {top5.map((p, idx) => (
                <div key={p.userId || idx} className="flex items-center justify-between rounded-lg border bg-muted/50 p-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border bg-card text-xs font-bold text-foreground">
                      {p.rank ?? idx + 1}
                    </span>
                    <span className="truncate text-sm font-semibold text-foreground sm:text-base">{p.name}</span>
                  </div>
                  <ScoreText value={p.score} />
                </div>
              ))}
            </div>
          </Card>

          <Card className="gap-3 p-5">
            <h3 className="flex items-center justify-between text-lg font-bold text-foreground">
              <span>ตารางคะแนนทีม</span>
              <span className="text-xs font-normal text-muted-foreground">คะแนนเฉลี่ยสมาชิก</span>
            </h3>
            <div className="flex flex-col gap-2.5">
              {state.teamBoard.map((team, idx) => {
                const rank = team.rank ?? idx + 1;
                const isWinner = rank === 1;
                const style = getTeamStyle(team.colorNo);
                return (
                  <div
                    key={team.id || idx}
                    className={cn(
                      "flex items-center justify-between rounded-xl p-3",
                      isWinner ? "border-2 border-amber-400 bg-amber-50 shadow-sm" : "border bg-muted/50",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className={cn(
                          "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-black",
                          isWinner ? "bg-amber-400 text-amber-950" : "border bg-card text-foreground",
                        )}
                      >
                        {rank}
                      </div>
                      <div className="flex items-center gap-2 truncate">
                        <span aria-hidden className={cn("size-3 shrink-0 rounded-full", style.dot)} />
                        <span className={cn("truncate text-sm font-bold sm:text-base", isWinner ? "text-amber-950" : "text-foreground")}>
                          ทีม{team.name}
                        </span>
                        {isWinner && (
                          <Badge className="shrink-0 border-amber-500/30 bg-amber-400 text-amber-950">
                            <CrownIcon aria-hidden />
                            ทีมชนะเลิศ
                          </Badge>
                        )}
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">({team.members} คน)</span>
                    </div>
                    <ScoreText value={team.score} />
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      ) : (
        top5.length > 3 && (
          <Card className="mx-auto mt-2 w-full max-w-xl gap-2 p-4">
            <div className="text-xs font-semibold text-muted-foreground">อันดับ 4 - 5</div>
            <div className="flex flex-col gap-2">
              {top5.slice(3, 5).map((p, idx) => (
                <div key={p.userId || idx} className="flex items-center justify-between text-sm sm:text-base">
                  <span className="font-medium text-foreground">
                    {p.rank ?? idx + 4}. {p.name}
                  </span>
                  <ScoreText value={p.score} />
                </div>
              ))}
            </div>
          </Card>
        )
      )}

      <div className="mx-auto mt-2 flex w-full max-w-xl items-center gap-3 rounded-[20px] border border-amber-accent/35 bg-amber-accent-soft px-4 py-3 text-left text-amber-accent-strong">
        <EggIcon className="size-7 shrink-0" aria-hidden="true" />
        <div className="flex flex-col gap-0.5">
          <span className="text-[15px] font-bold">แต้มเข้ากระเป๋าทุกคนแล้ว</span>
          <span className="text-[13px] opacity-90">
            นักเรียนเอาแต้มรอบนี้ไปสุ่มไข่ใบใหม่ได้ที่หน้าฟักไข่
          </span>
        </div>
      </div>

      <div className="flex items-center justify-center gap-4 pt-4">
        <Button asChild variant="outline" size="lg" className="rounded-full">
          <Link href="/i/live">กลับหน้ารายการห้อง</Link>
        </Button>
        <Button asChild size="lg" className="rounded-full px-8 shadow-md">
          <Link href={`/i/live/${state.id}/results`}>ดูรายงานผลคะแนน</Link>
        </Button>
      </div>
    </div>
  );
}
