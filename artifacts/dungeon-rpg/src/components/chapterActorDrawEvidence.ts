// Local chapter capture evidence: original creature body draw submissions only (before weapons,
// rings, shadows, fallback or status geometry are attached). Inactive outside
// the existing localhost QA session; no production render-loop instrumentation.
// Draw submission is not proof of visible screenshot pixels or all off-frustum actors.
type EvidenceWindow = Window & { __dungeonVeilChapterActorDrawEvidence?: () => unknown };
type Actor = { id: string; spawnTime: number };
type Live = { floor: number; key: string; camera: any; scene: any; actors: (Actor & { enemyType: string })[] };
type Visual = { root: any; scene: any; deathPlayed: boolean };
const bodyMeshes = new WeakMap<object, { actor: Actor; meshes: any[] }>();

function allowed(target: EvidenceWindow): boolean {
  try {
    return (target.location.hostname === '127.0.0.1' || target.location.hostname === 'localhost')
      && target.sessionStorage.getItem('dungeon-veil-runtime-evidence-v1') === '1';
  } catch { return false; }
}

export function registerChapterActorBody(scene: any, actor: Actor, target = window as EvidenceWindow): void {
  if (!allowed(target)) return;
  const meshes: any[] = [];
  scene?.traverse?.((node: any) => {
    if ((node.isMesh || node.isSkinnedMesh) && node.geometry) meshes.push(node);
  });
  if (meshes.length && !bodyMeshes.has(scene)) bodyMeshes.set(scene, { actor: { id: actor.id, spawnTime: actor.spawnTime }, meshes });
}

export function installChapterActorDrawEvidence(readLive: () => Live | null, target = window as EvidenceWindow) {
  if (!allowed(target)) return null;
  let disposed = false;
  let signature = '';
  let frame = 0;
  let consecutive = 0;
  let previousCamera: any = null;
  let previousScene: any = null;
  let armed: Live | null = null;
  let last: Live | null = null;
  const drawn = new Set<string>();
  let previousDrawn = new Set<string>();
  const armedMeshes = new Map<any, string>();
  const wrappers = new Map<any, { previous: any; hook: any }>();
  const valid = () => !disposed && allowed(target) ? readLive() : null;
  const actorKey = (actor: Actor) => JSON.stringify([actor.id, actor.spawnTime]);
  const keyOf = (live: Live) => JSON.stringify([live.floor, live.key, live.actors.map(actorKey).sort()]);
  const reset = () => {
    for (const [mesh, {previous, hook}] of wrappers) {
      if (mesh.onAfterRender === hook) mesh.onAfterRender = previous;
    }
    wrappers.clear();
    armedMeshes.clear();
    signature = '';
    consecutive = 0;
    previousCamera = previousScene = null;
    armed = last = null;
    drawn.clear();
    previousDrawn.clear();
  };
  const prepare = (visuals: ReadonlyMap<string, Visual>) => {
    const live = valid();
    if (!live || ![10, 11].includes(live.floor) || !live.actors.length) { reset(); return; }
    const next = keyOf(live);
    if (signature !== next || live.camera !== previousCamera || live.scene !== previousScene) {
      reset(); signature = next; previousCamera = live.camera; previousScene = live.scene;
    }
    armed = live;
    last = null;
    frame += 1;
    drawn.clear();
    armedMeshes.clear();
    for (const actor of live.actors) {
      const visual = visuals.get(actor.id);
      if (!visual?.root.visible || visual.root.parent !== live.scene || visual.deathPlayed) continue;
      const registered = bodyMeshes.get(visual.scene);
      if (!registered || actorKey(registered.actor) !== actorKey(actor)) continue;
      for (const mesh of registered.meshes) {
        armedMeshes.set(mesh, actorKey(actor));
        if (wrappers.has(mesh)) continue;
        const previous = mesh.onAfterRender;
        const hook = function(this: any, ...args: any[]) {
          previous?.apply(this, args);
          const material = args[4], camera = args[2];
          const id = armedMeshes.get(mesh);
          if (armed && id && camera === armed.camera
              && args[1] === armed.scene && !visual.deathPlayed
              && material && material.visible !== false && Number(material.opacity ?? 1) > 0) drawn.add(id);
        };
        wrappers.set(mesh, { previous, hook });
        mesh.onAfterRender = hook;
      }
    }
  };
  const finish = (contextHealthy: boolean) => {
    const live = valid();
    if (!contextHealthy || !armed || !live || keyOf(live) !== signature
      || live.camera !== armed.camera || live.scene !== armed.scene) { reset(); return; }
    // Current and immediately preceding frames must have a common matching body
    // generation. Room10 has a sole live boss; Room11 can legitimately have
    // living actors outside the frustum, so require a nonempty common subset.
    const matched = armed.actors.filter(actor => {
      const key = actorKey(actor);
      return drawn.has(key) && previousDrawn.has(key);
    });
    const ready = armed.floor === 10
      ? armed.actors.length === 1 && matched.length === 1 && matched[0].enemyType === 'boss'
      : matched.length > 0;
    consecutive = ready ? 2 : 0;
    if (ready) last = { ...armed, actors: matched };
    previousDrawn = new Set(drawn);
    armed = null;
  };
  const sample = () => {
    const live = valid();
    if (!live || (signature && keyOf(live) !== signature)) { reset(); return null; }
    if (!last || consecutive < 2 || live.camera !== last.camera || live.scene !== last.scene) return null;
    return { floor: last.floor, key: last.key, frame, consecutiveFrames: consecutive,
      actors: last.actors.map(actor => ({...actor})) };
  };
  target.__dungeonVeilChapterActorDrawEvidence = sample;
  target.addEventListener('dungeon-veil-room-preparing', reset);
  target.addEventListener('dungeon-veil-orientation-blocked', reset);
  const dispose = () => {
    disposed = true;
    reset();
    target.removeEventListener('dungeon-veil-room-preparing', reset);
    target.removeEventListener('dungeon-veil-orientation-blocked', reset);
    if (target.__dungeonVeilChapterActorDrawEvidence === sample) delete target.__dungeonVeilChapterActorDrawEvidence;
  };
  return { prepare, finish, sample, dispose };
}
