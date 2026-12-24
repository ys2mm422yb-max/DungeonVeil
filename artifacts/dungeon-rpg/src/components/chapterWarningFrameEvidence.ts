// One-shot localhost QA evidence only. A matching submitted visual/body is not
// a guarantee of visible pixels; the actual captured canvas must be reviewed.
type CaptureRequest = { floor: number; key: string; timeoutMs: number };
type RunSample = { floor: number; status: string; livingEnemies: number; livingEnemyIds: string[];
  playerLastAttackTime: number; playerX: number; playerY: number; hp: number; effects: string[] };
type ActorIdentity = { id: string; spawnTime: number };
type Live = { floor: number; key: string; generation: number; camera: any; scene: any; actors: ActorIdentity[]; run: RunSample };
type BodyReceipt = { floor: number; key: string; frame: number; actors: ActorIdentity[] };
type CaptureReceipt = { floor: number; key: string; actorIds: string[]; effectIds: string[]; frame: number;
  renderedAt: number; pngDataUrl: string; width: number; height: number; run: RunSample };
type EvidenceWindow = Window & { __dungeonVeilCaptureChapterWarningFrame?: (request: CaptureRequest) => Promise<CaptureReceipt | null> };
type Pending = { floor: number; key: string; generation: number; camera: any; scene: any;
  actors: ActorIdentity[]; expires: number; resolve: (value: CaptureReceipt | null) => void; timer: number };

function allowed(target: EvidenceWindow): boolean {
  try {
    return (target.location.hostname === '127.0.0.1' || target.location.hostname === 'localhost')
      && target.sessionStorage.getItem('dungeon-veil-runtime-evidence-v1') === '1';
  } catch { return false; }
}

const actorKey = (actor: ActorIdentity) => JSON.stringify([actor.id, actor.spawnTime]);
const relevant = (floor: number, id: string) => floor === 10
  ? id.startsWith('telegraph-room10-range-')
  : floor === 11 && (id.startsWith('telegraph-') || id.startsWith('mage-cast-'));

export function installChapterWarningFrameEvidence(readLive: () => Live | null, target = window as EvidenceWindow) {
  if (!allowed(target)) return null;
  let disposed = false;
  let pending: Pending | null = null;
  let armed: Live | null = null;
  const submitted = new Set<string>();
  const wrappers = new Map<any, { previous: any; hook: any }>();
  const clearFrame = () => {
    for (const [mesh, {previous, hook}] of wrappers) {
      if (mesh.onAfterRender === hook) mesh.onAfterRender = previous;
    }
    wrappers.clear();
    submitted.clear();
    armed = null;
  };
  const settle = (result: CaptureReceipt | null = null) => {
    clearFrame();
    const waiting = pending;
    pending = null;
    if (waiting) { target.clearTimeout(waiting.timer); waiting.resolve(result); }
  };
  const liveMatch = () => {
    if (!pending || disposed || !allowed(target) || performance.now() > pending.expires) return null;
    const live = readLive();
    return live && live.floor === pending.floor && live.key === pending.key
      && live.generation === pending.generation && live.camera === pending.camera
      && live.scene === pending.scene && live.actors.length > 0
      && live.actors.every(actor => pending!.actors.some(initial => actorKey(initial) === actorKey(actor))) ? live : null;
  };
  const capture = (request: CaptureRequest): Promise<CaptureReceipt | null> => {
    if (disposed || pending || !allowed(target) || !request || ![10, 11].includes(request.floor)
      || typeof request.key !== 'string' || !Number.isFinite(request.timeoutMs)
      || request.timeoutMs <= 0 || request.timeoutMs > 8000) return Promise.resolve(null);
    const live = readLive();
    if (!live || live.floor !== request.floor || live.key !== request.key || !live.actors.length) return Promise.resolve(null);
    return new Promise(resolve => {
      const timer = target.setTimeout(() => settle(), request.timeoutMs);
      pending = { floor: live.floor, key: live.key, generation: live.generation,
        camera: live.camera, scene: live.scene, actors: live.actors.map(actor => ({...actor})), expires: performance.now() + request.timeoutMs, resolve, timer };
    });
  };
  const prepare = (circles: ReadonlyMap<string, any>, beams: ReadonlyMap<string, any>) => {
    if (!pending) return;
    clearFrame();
    const live = liveMatch();
    if (!live) { settle(); return; }
    armed = live;
    for (const id of live.run.effects.filter(id => relevant(live.floor, id))) {
      const circle = circles.get(id), beam = beams.get(id);
      // The actual ring, ground beam fill/outline only; not light, arrow cue or fallback.
      const meshes = circle?.parent === live.scene && circle.visible ? [circle.userData?.ring]
        : beam?.parent === live.scene && beam.visible ? beam.children : [];
      for (const mesh of meshes ?? []) {
        if (!mesh?.geometry || !mesh.visible || wrappers.has(mesh)) continue;
        const previous = mesh.onAfterRender;
        const hook = function(this: any, ...args: any[]) {
          previous?.apply(this, args);
          const material = args[4];
          if (armed && args[1] === armed.scene && args[2] === armed.camera
              && material && material.visible !== false && Number(material.opacity ?? 1) > 0) submitted.add(id);
        };
        wrappers.set(mesh, { previous, hook });
        mesh.onAfterRender = hook;
      }
    }
  };
  const finish = (canvas: HTMLCanvasElement, contextHealthy: boolean, readBody: () => BodyReceipt | null) => {
    if (!pending) return;
    const live = liveMatch();
    if (!contextHealthy || !live || !armed || !canvas?.width || !canvas.height) { settle(); return; }
    const candidateEffects = [...submitted].filter(id => live.run.effects.includes(id) && relevant(live.floor, id));
    const body = candidateEffects.length ? readBody() : null;
    if (!body || body.floor !== live.floor || body.key !== live.key || !candidateEffects.length) { clearFrame(); return; }
    const drawOwners = body.actors.filter(actor => live.actors.some(current => actorKey(current) === actorKey(actor)));
    const actorIds = drawOwners.map(actor => actor.id);
    // Enemy telegraph IDs end with their actual actor ID. Require unique ownership
    // and that exact owner's current body generation in this frame, not another fighter.
    const effectIds = candidateEffects.filter(effectId => {
      const owners = live.actors.filter(actor => effectId.endsWith('-' + actor.id));
      return owners.length === 1 && drawOwners.some(owner => actorKey(owner) === actorKey(owners[0]));
    });
    if (!effectIds.length || !actorIds.length || (live.floor === 10 && actorIds.length !== live.run.livingEnemies)) { clearFrame(); return; }
    try {
      // Synchronously copy exactly this render before WebGL may clear its drawing buffer.
      const renderedAt = performance.now(), pngDataUrl = canvas.toDataURL('image/png');
      if (!pngDataUrl.startsWith('data:image/png;base64,') || pngDataUrl.length <= 22) { settle(); return; }
      settle({ floor: live.floor, key: live.key, actorIds, effectIds,
        frame: body.frame, renderedAt, pngDataUrl, width: canvas.width, height: canvas.height, run: live.run });
    } catch { settle(); }
  };
  const cancel = () => settle();
  target.__dungeonVeilCaptureChapterWarningFrame = capture;
  target.addEventListener('dungeon-veil-room-preparing', cancel);
  target.addEventListener('dungeon-veil-orientation-blocked', cancel);
  const dispose = () => {
    disposed = true; cancel();
    target.removeEventListener('dungeon-veil-room-preparing', cancel);
    target.removeEventListener('dungeon-veil-orientation-blocked', cancel);
    if (target.__dungeonVeilCaptureChapterWarningFrame === capture) delete target.__dungeonVeilCaptureChapterWarningFrame;
  };
  return { prepare, finish, dispose };
}
