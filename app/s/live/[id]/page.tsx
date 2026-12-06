"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { HatchScene } from "@/components/pets/hatch-scene";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { PlayerQuestion } from "@/components/live/player-question";
import { PlayerReveal } from "@/components/live/player-reveal";
import { PlayerLeaderboard } from "@/components/live/player-leaderboard";
import { PlayerEnded } from "@/components/live/player-ended";
import { LobbyView } from "@/components/student/live/lobby-view";
import { PlayerHeader } from "@/components/student/live/player-header";
import { PlayerScreen } from "@/components/student/live/player-screen";
import { PlayerConnecting, PlayerLoadError } from "@/components/student/live/player-status";
import { TeamBoard } from "@/components/student/live/team-board";
import { TeamRankBanner } from "@/components/student/live/team-rank-banner";
import { usePlayerSession } from "@/components/student/live/use-player-session";
import type { PetMe } from "@/lib/pets";

function fetchPetMe(): Promise<PetMe | null> {
  return fetch("/api/pets/me", { cache: "no-store" })
    .then((res) => (res.ok ? (res.json() as Promise<PetMe>) : null))
    .catch(() => null);
}

// Student side of a live quiz room. The phase (lobby / question / reveal / leaderboard / ended) comes from the polled session.
export default function StudentLiveSessionPage() {
  const rawId = useParams()?.id;
  const id = Array.isArray(rawId) ? rawId[0] : rawId;
  const router = useRouter();
  const searchParams = useSearchParams();
  const hasFirstEggParam = searchParams.get("firstEgg") === "1";
  const [firstEgg, setFirstEgg] = useState(false);
  if (hasFirstEggParam && !firstEgg) {
    setFirstEgg(true);
  }
  useEffect(() => {
    if (hasFirstEggParam && id) {
      router.replace(`/s/live/${id}`, { scroll: false });
    }
  }, [hasFirstEggParam, id, router]);

  const s = usePlayerSession(id);
  const { state, activeTeam } = s;

  // Companion data: loaded once on mount (not per poll). null = loading or failed, the quiz still works.
  const [petMe, setPetMe] = useState<PetMe | null>(null);
  // Captured on open: the post-hatch refetch clears petMe.egg and grows petMe.pets while the reveal is still showing.
  const [hatch, setHatch] = useState<{ eggId: string; petsBefore: number; attemptId: number } | null>(null);
  const [hatchError, setHatchError] = useState("");
  const attemptSeqRef = useRef(0);
  const hatchTriggerRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchPetMe().then((data) => {
      if (!cancelled) setPetMe(data);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function openHatch() {
    if (!petMe?.egg) return;
    hatchTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    attemptSeqRef.current += 1;
    setHatchError("");
    setHatch({
      eggId: petMe.egg.id,
      petsBefore: petMe.pets.length,
      attemptId: attemptSeqRef.current,
    });
  }

  // Just received the first egg: open the hatch dialog once on arrival (the lobby button reopens it after a close).
  const autoOpenedRef = useRef(false);
  const phase = state?.phase;
  const eggToHatch = petMe?.egg?.id;
  useEffect(() => {
    if (autoOpenedRef.current || !firstEgg || phase !== "lobby" || !eggToHatch) return;
    autoOpenedRef.current = true;
    openHatch();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires once per egg arrival; openHatch reads current petMe
  }, [firstEgg, phase, eggToHatch]);

  // Game started while this student still has an unhatched egg and no partner: hatch it once (the first pet becomes
  // the partner server-side). hatchStartedRef = HatchScene already sent a hatch request, so never send a second.
  const hatchStartedRef = useRef(false);
  const fallbackRef = useRef(false);
  const hasPartner = Boolean(petMe?.partner);
  const fallbackTriesRef = useRef(0);
  const [retryTick, setRetryTick] = useState(0);
  useEffect(() => {
    if (fallbackRef.current || hatchStartedRef.current || !phase || phase === "lobby" || !eggToHatch || hasPartner) return;
    fallbackRef.current = true; // one request in flight at a time; released only on failure (see below)
    setHatch(null);
    setHatchError("");
    void fetch(`/api/pets/${eggToHatch}/hatch`, { method: "POST" })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return fetchPetMe();
      })
      .then((data) => data && setPetMe(data))
      .catch(() => {
        // Bounded retry: release the guard after a pause and re-run the effect (max 3 attempts per page load).
        if (++fallbackTriesRef.current >= 3) return;
        setTimeout(() => {
          fallbackRef.current = false;
          setRetryTick((n) => n + 1);
        }, 3000);
      });
  }, [phase, eggToHatch, hasPartner, retryTick]);

  if (!s.mounted) return null;
  if (s.error) return <PlayerLoadError message={s.error.message} onRetry={() => s.refresh()} />;
  if (!state) return <PlayerConnecting />;

  const teamBoard = Array.isArray(state.teamBoard) ? state.teamBoard : [];
  return (
    <PlayerScreen bgUrl={s.bgUrl} className="select-none justify-between">
      <PlayerHeader
        title={state.title}
        muted={s.muted}
        onToggleMute={s.toggleMute}
        team={activeTeam}
        rank={s.isRankPhase ? s.activeRank : null}
      />

      <main ref={mainRef} tabIndex={-1} className="relative z-10 my-auto flex flex-1 flex-col justify-center py-2 outline-none">
        {activeTeam && s.isRankPhase && <TeamRankBanner team={activeTeam} standing={s.activeTeamStanding} rank={s.activeRank} />}

        {state.phase === "lobby" && (
          <LobbyView
            team={activeTeam}
            playerCount={typeof state.players === "number" ? state.players : 0}
            firstEgg={firstEgg}
            hasEgg={Boolean(petMe?.egg)}
            partnerName={petMe?.partner?.name ?? null}
            partnerModelUrl={petMe?.partner?.modelUrl ?? null}
            onHatch={openHatch}
          />
        )}
        <Dialog
          open={state.phase === "lobby" && hatch !== null}
          onOpenChange={(open) => {
            if (!open) {
              setHatch(null);
              setHatchError("");
            }
          }}
        >
          <DialogContent
            showCloseButton={false}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              const target = hatchTriggerRef.current;
              if (target && target.isConnected) {
                target.focus();
                return;
              }
              mainRef.current?.focus();
            }}
            className="fixed inset-0 top-0 left-0 z-[110] flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 bg-background px-4 pt-2 pb-4 sm:max-w-none"
          >
            <DialogTitle className="sr-only">ฟักไข่</DialogTitle>
            {hatch && (
              <HatchScene
                key={hatch.attemptId}
                eggId={hatch.eggId}
                totalPetsBefore={hatch.petsBefore}
                onBack={() => {
                  setHatch(null);
                  setHatchError("");
                }}
                onHatchStart={() => {
                  hatchStartedRef.current = true;
                }}
                onError={(msg) => {
                  hatchStartedRef.current = false;
                  if (attemptSeqRef.current !== hatch.attemptId) return;
                  setHatchError(msg);
                }}
                onHatched={() => {
                  if (attemptSeqRef.current === hatch.attemptId) {
                    setHatchError("");
                  }
                  void fetchPetMe().then((data) => data && setPetMe(data));
                }}
              />
            )}
            {hatchError && (
              <p role="alert" className="absolute inset-x-4 bottom-4 z-20 text-center text-xs text-destructive">
                {hatchError}
              </p>
            )}
          </DialogContent>
        </Dialog>
        {state.phase === "question" && (
          <PlayerQuestion
            state={state}
            sessionId={id || ""}
            score={state.me?.totalScore ?? 0}
            petMe={petMe}
            onRefresh={s.refresh}
          />
        )}
        {state.phase === "reveal" && <PlayerReveal state={state} petMe={petMe} />}
        {state.phase === "leaderboard" && <PlayerLeaderboard state={state} />}
        {state.phase === "ended" && (
          <div className="flex w-full flex-1 flex-col justify-between gap-4">
            {state.team_mode && teamBoard.length > 0 && <TeamBoard teams={teamBoard} myTeam={activeTeam} />}
            <PlayerEnded state={state} sessionId={id || ""} />
          </div>
        )}
      </main>
    </PlayerScreen>
  );
}
