"use client";

import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { CHOICE_STYLES } from "@/lib/live";
import { cn } from "@/lib/utils";
import { CompanionCard, QuizChoiceGrid, QuizTopBar, type QuizChoiceItem } from "./companion-card";
import * as sound from "@/lib/live-sound";
import type { PetMe } from "@/lib/pets";

export interface PlayerRevealState {
  me?: {
    chosen?: string | null;
    correct?: boolean;
    answered?: boolean;
    points?: number;
    totalScore?: number;
    rank?: number | null;
  };
  question?: {
    choices?: QuizChoiceItem[];
    answer?: string | null;
  } | null;
  answer?: string | null;
  index: number;
  total: number;
  playerCount?: number;
}

export function PlayerReveal({
  state,
  petMe = null,
  guest = false,
}: {
  state: PlayerRevealState;
  petMe?: PetMe | null;
  /** No account: no companion card. */
  guest?: boolean;
}) {
  const { me = {}, question, answer, index, total, playerCount } = state;
  const isCorrect = !!me.correct;
  const hasAnswered = !!me.answered;
  const points = me.points || 0;
  const totalScore = me.totalScore || 0;
  const rank = me.rank;
  const unit = guest ? "คะแนน" : "แต้ม"; // แต้ม goes to the pet wallet, which guests do not have
  const choices = question?.choices || [];
  const correctId = answer ?? question?.answer ?? null;
  const correctIdx = correctId ? choices.findIndex((c) => c.id === correctId) : -1;
  const answerLetter =
    correctIdx >= 0 ? (CHOICE_STYLES[correctIdx]?.label ?? ["ก", "ข", "ค", "ง"][correctIdx] ?? "") : "";

  const playedIndexRef = useRef<number | null>(null);

  // SFX: correct/wrong at reveal (guarded by question index, plays once per reveal)
  useEffect(() => {
    if (playedIndexRef.current === index) return;
    playedIndexRef.current = index;

    if (isCorrect) {
      sound.play("correct");
    } else {
      sound.play("wrong");
    }
  }, [index, isCorrect]);

  const scoreSummary = `คะแนนรวม ${totalScore.toLocaleString()}${
    rank ? ` · อันดับที่ ${rank}${playerCount ? ` จาก ${playerCount} คน` : ""}` : ""
  }`;

  return (
    <div className="mx-auto flex h-full w-full max-w-lg flex-1 flex-col justify-between gap-2.5 py-1 sm:gap-3 sm:py-2">
      <QuizTopBar
        index={index}
        total={total}
        score={totalScore}
        rightSlot={
          <Badge variant="secondary" className="rounded-full px-3 py-1 text-xs font-semibold">
            เฉลยแล้ว
          </Badge>
        }
      />

      {!guest && (
        <CompanionCard
          phase={isCorrect ? "correct" : "wrong"}
          score={totalScore}
          gain={isCorrect ? points : 0}
          petMe={petMe}
        />
      )}

      <div
        className={cn(
          "mv-pop rounded-[18px] border px-3 py-2 text-center",
          isCorrect
            ? "border-success/30 bg-success-soft text-success"
            : "border-destructive/30 bg-destructive/10 text-destructive",
        )}
      >
        <div className="text-base font-bold">
          {isCorrect
            ? `ถูกต้อง +${points.toLocaleString()} ${unit}`
            : answerLetter
              ? `ยังไม่ถูก คำตอบคือ ${answerLetter}`
              : hasAnswered
                ? "ยังไม่ถูก"
                : "ไม่ได้ส่งคำตอบ"}
        </div>
        <p className="mt-0.5 text-xs">
          {isCorrect ? scoreSummary : `ไม่เสีย${unit} ลองข้อต่อไปได้เลย · ${scoreSummary}`}
        </p>
      </div>

      {choices.length > 0 && (
        <QuizChoiceGrid
          choices={choices}
          selectedId={me.chosen ?? null}
          correctId={correctId}
          revealed
          disabled
        />
      )}

      <p className="py-1 text-center text-xs text-muted-foreground motion-safe:animate-pulse">
        รอผู้สอนเปิดตารางคะแนนหรือข้อถัดไป…
      </p>
    </div>
  );
}
