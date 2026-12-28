"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { MonitorIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { CompanionCard, QuizChoiceGrid, QuizTopBar } from "./companion-card";
import * as sound from "@/lib/live-sound";
import type { PetMe } from "@/lib/pets";

interface LiveChoice {
  id: string;
  text: string;
}

export interface PlayerQuestionState {
  question?: {
    time_limit_sec?: number;
    choices?: LiveChoice[];
  } | null;
  index: number;
  total: number;
  deadline?: string | null;
  now?: string | null;
  me?: {
    chosen?: string | null;
    answered?: boolean;
  };
}

export function PlayerQuestion({
  state,
  sessionId,
  score = 0,
  petMe = null,
  guest = false,
  onRefresh,
}: {
  state: PlayerQuestionState;
  sessionId: string;
  score?: number;
  petMe?: PetMe | null;
  /** No account: guest API, no companion card (it talks about points and eggs). */
  guest?: boolean;
  onRefresh?: () => void;
}) {
  const { question, index, total, deadline, now, me } = state;
  const choices = useMemo(() => question?.choices || [], [question?.choices]);

  const [submitting, setSubmitting] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(me?.chosen || null);
  const [hasAnswered, setHasAnswered] = useState(!!me?.answered);
  const [statusMessage, setStatusMessage] = useState(
    me?.answered ? "ส่งคำตอบแล้ว รอเฉลย" : ""
  );

  // Reset when the question index changes; for the same index only sync in the "answered"
  // direction, so a stale refetch can't re-enable buttons after an optimistic answer.
  const [prevIndex, setPrevIndex] = useState(index);
  if (prevIndex !== index) {
    setPrevIndex(index);
    setHasAnswered(!!me?.answered);
    setSelectedChoice(me?.chosen || null);
    setStatusMessage(me?.answered ? "ส่งคำตอบแล้ว รอเฉลย" : "");
  } else if (me?.answered && !hasAnswered) {
    setHasAnswered(true);
    if (me.chosen) setSelectedChoice(me.chosen);
    setStatusMessage("ส่งคำตอบแล้ว รอเฉลย");
  }

  // Remaining timer for player
  const [remainingSec, setRemainingSec] = useState(() => {
    if (!deadline) return question?.time_limit_sec || 20;
    const serverOffset = now ? Date.parse(now) - Date.now() : 0;
    const currentServerTime = Date.now() + serverOffset;
    return Math.max(0, Math.ceil((Date.parse(deadline) - currentServerTime) / 1000));
  });

  useEffect(() => {
    if (!deadline) return;
    const serverOffset = now ? Date.parse(now) - Date.now() : 0;
    const timer = setInterval(() => {
      const currentServerTime = Date.now() + serverOffset;
      const left = Math.max(0, Math.ceil((Date.parse(deadline) - currentServerTime) / 1000));
      setRemainingSec(left);
    }, 250);

    return () => clearInterval(timer);
  }, [deadline, now]);

  // Bell once per question when 5s remain (muted = silent via sound engine)
  const bellIndexRef = useRef<number | null>(null);
  useEffect(() => {
    if (remainingSec <= 5 && remainingSec > 0 && bellIndexRef.current !== index) {
      bellIndexRef.current = index;
      sound.bell();
    }
  }, [remainingSec, index]);

  // Cut the bell when leaving the question (early reveal)
  useEffect(() => () => sound.stopBell(), []);

  const handleSelectChoice = useCallback(
    async (choiceId: string) => {
      if (hasAnswered || submitting || !sessionId) return;
      sound.play("answer");
      try {
        // optimistic: show "sent" immediately, roll back below on failure
        setSubmitting(true);
        setSelectedChoice(choiceId);
        setHasAnswered(true);
        setStatusMessage("ส่งคำตอบแล้ว รอเฉลย");

        const res = await fetch(`${guest ? "/api/play" : "/api/live"}/${sessionId}/answer`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question_idx: index,
            chosen: choiceId,
          }),
        });

        if (!res.ok) {
          const rawErr: unknown = await res.json().catch(() => ({}));
          const errMsg =
            rawErr && typeof rawErr === "object" && "error" in rawErr && typeof rawErr.error === "string"
              ? rawErr.error
              : null;
          // Handle 409 cases: หมดเวลา, ตอบไปแล้ว
          if (res.status === 409) {
            setHasAnswered(true);
            setStatusMessage(errMsg || "ส่งคำตอบแล้ว");
          } else {
            setHasAnswered(false);
            setSelectedChoice(null);
            setStatusMessage(errMsg || "เกิดข้อผิดพลาดในการส่งคำตอบ");
          }
          if (onRefresh) onRefresh();
        }
      } catch (e: unknown) {
        console.error("Answer submit failed:", e);
        setHasAnswered(false);
        setSelectedChoice(null);
        setStatusMessage("เชื่อมต่อขัดข้อง โปรดลองใหม่");
      } finally {
        setSubmitting(false);
      }
    },
    [hasAnswered, submitting, sessionId, guest, index, onRefresh]
  );

  // Keyboard navigation for answer buttons (1, 2, 3, 4 or A, B, C, D)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (hasAnswered || submitting) return;
      const key = e.key?.toLowerCase();
      let pickedIndex = -1;
      if (key === "1" || key === "a") pickedIndex = 0;
      else if (key === "2" || key === "b") pickedIndex = 1;
      else if (key === "3" || key === "c") pickedIndex = 2;
      else if (key === "4" || key === "d") pickedIndex = 3;

      if (pickedIndex >= 0 && choices[pickedIndex]) {
        e.preventDefault();
        handleSelectChoice(choices[pickedIndex].id);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [hasAnswered, submitting, choices, handleSelectChoice]);


  return (
    <div className="mx-auto flex h-full w-full max-w-lg flex-1 flex-col justify-between gap-2.5 py-1 sm:gap-3 sm:py-2">
      <QuizTopBar
        index={index}
        total={total}
        score={score}
        rightSlot={
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1">
            <span className="text-xs text-muted-foreground">เหลือเวลา</span>
            <span
              className={cn(
                "font-mono text-base font-bold tabular-nums",
                !hasAnswered && remainingSec <= 5
                  ? "text-destructive motion-safe:animate-pulse"
                  : "text-primary",
              )}
            >
              {hasAnswered ? "—" : `${remainingSec}s`}
            </span>
          </span>
        }
      />

      {!guest && <CompanionCard phase={hasAnswered ? "answered" : "asking"} score={score} petMe={petMe} />}

      {hasAnswered ? (
        <div className="mv-pop rounded-[18px] border border-primary/25 bg-primary-soft px-3 py-2 text-center">
          <div className="text-[15px] font-bold text-foreground">
            {statusMessage || "ส่งคำตอบแล้ว รอเฉลย"}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            คำตอบถูกบันทึกแล้ว รอผู้สอนเปิดเฉลยบนจอ
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-0.5 text-center">
          {statusMessage && (
            <div
              role="alert"
              className="mb-1.5 rounded-xl border border-destructive/20 bg-destructive/10 p-2.5 text-sm font-semibold text-destructive motion-safe:animate-in motion-safe:fade-in"
            >
              <div>{statusMessage}</div>
              <p className="mt-0.5 text-xs font-normal opacity-90">
                แตะเลือกคำตอบอีกครั้งเพื่อลองใหม่
              </p>
            </div>
          )}
          <div className="inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold text-primary">
            <MonitorIcon className="size-4" aria-hidden="true" />
            <span>ดูคำถามบนจอผู้สอน</span>
          </div>
          <p className="text-xs text-muted-foreground">
            แตะเลือกคำตอบด้านล่าง
            {/* Keyboard hint only on devices with a fine pointer (hidden on touch) */}
            <span className="hidden [@media(pointer:fine)]:inline"> หรือกด 1-4 บนคีย์บอร์ด</span>
          </p>
        </div>
      )}

      <QuizChoiceGrid
        choices={choices}
        selectedId={selectedChoice}
        disabled={hasAnswered || submitting}
        onSelect={handleSelectChoice}
      />
    </div>
  );
}
