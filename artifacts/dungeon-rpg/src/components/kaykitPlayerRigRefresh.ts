export type ArmorRefreshIdentity = { armorId: string; usedFallback: boolean };
type Callbacks<Rig> = {
  available: () => boolean;
  desired: () => ArmorRefreshIdentity;
  mounted: () => ArmorRefreshIdentity;
  identify: (rig: Rig) => ArmorRefreshIdentity;
  load: () => Promise<Rig>;
  discard: (rig: Rig) => void;
  // Must either publish successfully and return previous rig, or throw while
  // previous rig remains mounted. Retiring previous is a separate operation.
  commit: (rig: Rig) => Rig | null;
  retire: (rig: Rig) => void;
  report: (error: unknown) => void;
  wait?: (ms: number) => Promise<void>;
};
const same = (a: ArmorRefreshIdentity, b: ArmorRefreshIdentity) =>
  a.armorId === b.armorId && a.usedFallback === b.usedFallback;
const key = (identity: ArmorRefreshIdentity) => JSON.stringify([identity.armorId, identity.usedFallback]);

function retryableTransport(error: unknown): boolean {
  return error instanceof TypeError && /^(?:Load failed|Failed to fetch|NetworkError when attempting to fetch resource\.)$/i.test(error.message);
}

export function createLatestArmorRefresh<Rig>(cb: Callbacks<Rig>) {
  let generation = 0;
  let desiredKey: string | null = null;
  let running: { key: string; generation: number } | null = null;
  let failedKey: string | null = null;
  const wait = cb.wait ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  return async function refresh(): Promise<void> {
    let reportSent = false;
    const reportOnce = (error: unknown) => {
      if (reportSent) return;
      reportSent = true;
      // Default production reporter is console.error. Unexpected reporting
      // callback failure must not become an unhandled listener promise.
      try { cb.report(error); }
      catch (reportError) { console.error('Armor refresh diagnostic reporter failed', error, reportError); }
    };
    let job: { key: string; generation: number } | null = null;
    let pendingRig: Rig | null = null;
    const discardPending = () => {
      if (pendingRig === null) return;
      const rig = pendingRig;
      pendingRig = null; // disposal attempted once even if callback throws
      cb.discard(rig);
    };
    try {
      if (!cb.available()) return;
      const target = cb.desired();
      const targetKey = key(target);
      if (desiredKey !== targetKey) {
        desiredKey = targetKey;
        generation++;
        failedKey = null;
        running = null;
      }
      if (same(cb.mounted(), target) || failedKey === targetKey || running?.key === targetKey) return;
      job = { key: targetKey, generation };
      running = job;
      const captured = job;
      const current = () => cb.available() && generation === captured.generation &&
        desiredKey === captured.key && same(cb.desired(), target);
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!current()) return;
        try {
          pendingRig = await cb.load();
        } catch (error) {
          if (!current()) return;
          if (attempt === 0 && retryableTransport(error)) {
            await wait(150);
            continue;
          }
          throw error;
        }
        if (!current()) { discardPending(); return; }
        if (pendingRig === null || !same(cb.identify(pendingRig), target)) {
          throw new Error('Loaded armor does not match current requested armor');
        }
        const previous = cb.commit(pendingRig);
        pendingRig = null; // new actual rig is committed; never discard it on old cleanup failure
        if (previous !== null) cb.retire(previous);
        return;
      }
    } catch (error) {
      // Only a still-current generation may latch its own terminal state.
      if (job && generation === job.generation && desiredKey === job.key) failedKey = job.key;
      let terminal = error;
      try { discardPending(); }
      catch (cleanupError) {
        terminal = new AggregateError([error, cleanupError], 'Armor refresh and pending-rig disposal failed');
      }
      reportOnce(terminal);
    } finally {
      if (job && running === job) running = null;
    }
  };
}
