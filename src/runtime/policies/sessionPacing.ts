export const SESSION_BUDGET_MINUTES = 10;
export const WIND_DOWN_THRESHOLD_MINUTES = 2;
export const MAX_TURNS = 40;

export interface PacingContext {
  turnCount: number;
  sessionStartedAt: number;
  now?: number;
}

export interface PacingResult {
  withinBudget: boolean;
  shouldWindDown: boolean;
  minutesElapsed: number;
  minutesRemaining: number;
}

export function checkSessionPacing(ctx: PacingContext): PacingResult {
  const now = ctx.now ?? Date.now();
  const elapsedMs = now - ctx.sessionStartedAt;
  const minutesElapsed = elapsedMs / 60_000;
  const minutesRemaining = Math.max(0, SESSION_BUDGET_MINUTES - minutesElapsed);

  const timeExceeded = minutesElapsed >= SESSION_BUDGET_MINUTES;
  const turnsExceeded = ctx.turnCount >= MAX_TURNS;
  const withinBudget = !timeExceeded && !turnsExceeded;

  const shouldWindDown =
    minutesRemaining <= WIND_DOWN_THRESHOLD_MINUTES || ctx.turnCount >= MAX_TURNS - 5;

  return {
    withinBudget,
    shouldWindDown,
    minutesElapsed: Math.round(minutesElapsed * 100) / 100,
    minutesRemaining: Math.round(minutesRemaining * 100) / 100,
  };
}
