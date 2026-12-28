"use client";

import { PlayerEnded } from "@/components/live/player-ended";
import { PlayerLeaderboard } from "@/components/live/player-leaderboard";
import { PlayerQuestion } from "@/components/live/player-question";
import { PlayerReveal } from "@/components/live/player-reveal";
import { LobbyView } from "./lobby-view";
import { PlayerHeader } from "./player-header";
import { PlayerScreen } from "./player-screen";
import { PlayerConnecting, PlayerLoadError } from "./player-status";
import { TeamBoard } from "./team-board";
import { TeamRankBanner } from "./team-rank-banner";
import { usePlayerSession } from "./use-player-session";

/** Live room for a player without an account: the student room minus everything tied to one (pets, wallet, history). */
export function GuestRoom({ id }: { id: string }) {
  const s = usePlayerSession(id, { guest: true });
  const { state, activeTeam } = s;

  if (!s.mounted) return null;
  if (s.error) return <PlayerLoadError message={s.error.message} onRetry={() => s.refresh()} exitHref="/play" />;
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
        exitHref="/play"
      />

      <main className="relative z-10 my-auto flex flex-1 flex-col justify-center py-2">
        {activeTeam && s.isRankPhase && <TeamRankBanner team={activeTeam} standing={s.activeTeamStanding} rank={s.activeRank} />}

        {state.phase === "lobby" && (
          <LobbyView team={activeTeam} playerCount={typeof state.players === "number" ? state.players : 0} />
        )}
        {state.phase === "question" && (
          <PlayerQuestion
            state={state}
            sessionId={id}
            score={state.me?.totalScore ?? 0}
            guest
            onRefresh={s.refresh}
          />
        )}
        {state.phase === "reveal" && <PlayerReveal state={state} guest />}
        {state.phase === "leaderboard" && <PlayerLeaderboard state={state} />}
        {state.phase === "ended" && (
          <div className="flex w-full flex-1 flex-col justify-between gap-4">
            {state.team_mode && teamBoard.length > 0 && <TeamBoard teams={teamBoard} myTeam={activeTeam} />}
            <PlayerEnded state={state} sessionId={id} guest />
          </div>
        )}
      </main>
    </PlayerScreen>
  );
}
