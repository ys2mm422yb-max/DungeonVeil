// A mounted WorldBoss combat clock, not the server reservation clock.
// Real engine/renderer timestamps stay in the browser's performance timebase.
export function createWorldBossOrientationClock() {
  let blockedSince: number | null = null;
  let pausedMs = 0;
  let lastBoundary = 0;
  return {
    setBlocked(blocked: boolean, timestamp: number): boolean {
      if (blocked === (blockedSince !== null)) return false;
      const at = Math.max(lastBoundary, timestamp);
      lastBoundary = at;
      if (blocked) blockedSince = at;
      else if (blockedSince !== null) {
        pausedMs += at - blockedSince;
        blockedSince = null;
      }
      return true;
    },
    sample(timestamp: number): { now: number; blocked: boolean } {
      const wall = blockedSince ?? Math.max(lastBoundary, timestamp);
      return { now: wall - pausedMs, blocked: blockedSince !== null };
    },
  };
}

type OrientationClock = ReturnType<typeof createWorldBossOrientationClock>;
type OrientationClockEnvironment = {
  target: EventTarget;
  now: () => number;
  isBlocked: () => boolean;
};

export function isWorldBossOrientationBlocked(): boolean {
  return document.documentElement.dataset.dungeonVeilOrientation === 'blocked';
}

export function bindWorldBossOrientationClock(
  clock: OrientationClock,
  onChange: (blocked: boolean, timestamp: number) => void = () => {},
  environment: OrientationClockEnvironment = {
    target: window, now: () => performance.now(), isBlocked: isWorldBossOrientationBlocked,
  },
): () => void {
  const sync = () => {
    const blocked = environment.isBlocked();
    const at = environment.now();
    if (clock.setBlocked(blocked, at)) onChange(blocked, at);
  };
  environment.target.addEventListener('dungeon-veil-orientation-blocked', sync);
  environment.target.addEventListener('dungeon-veil-orientation-ready', sync);
  sync();
  return () => {
    environment.target.removeEventListener('dungeon-veil-orientation-blocked', sync);
    environment.target.removeEventListener('dungeon-veil-orientation-ready', sync);
  };
}
