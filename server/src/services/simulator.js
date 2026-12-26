/**
 * Always-live ball simulator for the "demo" match.
 * Drives at least one ball every <= 3 seconds and loops forever across match cycles.
 */
export function createBallSimulator({ matchService, matchId = 'demo', intervalMs = 2500, logger = console }) {
  let timer = null;
  let postMatchCooldownTicks = 0;

  function tick() {
    try {
      const match = matchService.getMatch(matchId);
      if (!match || match.simulatorPaused) return;

      const scorecard = matchService.getScorecard(matchId);
      if (scorecard.isCycleComplete) {
        // Let fans see the final match result & summary briefly (2 ticks ~5s), then start a fresh cycle!
        if (postMatchCooldownTicks < 2) {
          postMatchCooldownTicks += 1;
          return;
        }
        postMatchCooldownTicks = 0;
        matchService.startNextCycle(matchId);
        // Immediately bowl ball 1 of the new cycle so the feed stays vibrant
        matchService.recordBall(matchId);
        return;
      }

      postMatchCooldownTicks = 0;
      matchService.recordBall(matchId);
    } catch (err) {
      logger.error(`[simulator] tick error: ${err.message}`);
    }
  }

  return {
    start() {
      if (timer) return;
      logger.info(`[simulator] starting live demo match "${matchId}" every ${intervalMs}ms`);
      timer = setInterval(tick, intervalMs);
      timer.unref?.();
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
      logger.info(`[simulator] stopped`);
    },
    step() {
      return matchService.recordBall(matchId);
    },
    isRunning: () => Boolean(timer)
  };
}
