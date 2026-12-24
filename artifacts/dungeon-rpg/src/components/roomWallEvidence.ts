// Read-only wall evidence for the existing localhost runtime QA session.
type WallEvidence = {
  floor: number;
  key: string;
  playerX: number;
  playerZ: number;
  walls: Array<{ id: number; role: string; x: number; z: number; fade: number;
    materials: Array<{ opacity: number; depthTest: boolean; depthWrite: boolean }> }>;
};
type EvidenceWindow = Window & { __dungeonVeilWallEvidence?: () => WallEvidence | null };

function allowed(target: EvidenceWindow): boolean {
  try {
    return (target.location.hostname === '127.0.0.1' || target.location.hostname === 'localhost')
      && target.sessionStorage.getItem('dungeon-veil-runtime-evidence-v1') === '1';
  } catch { return false; }
}

export function installRoomWallEvidence(read: () => WallEvidence | null, target = window as EvidenceWindow): () => void {
  if (!allowed(target)) return () => {};
  let live = true;
  const sample = () => live && allowed(target) ? read() : null;
  target.__dungeonVeilWallEvidence = sample;
  return () => {
    live = false;
    if (target.__dungeonVeilWallEvidence === sample) delete target.__dungeonVeilWallEvidence;
  };
}

export function collectRoomWallEvidence(input: {
  floor: number; key: string; expected?: string; ready?: string; activeKey: string;
  pending: boolean; disposed: boolean; attached: boolean; portrait: boolean;
  lifecycleReady: boolean; playing: boolean; playerX: number; playerZ: number; room: any;
}): WallEvidence | null {
  const { floor, key, expected, ready, activeKey, pending, disposed, attached, portrait,
    lifecycleReady, playing, playerX, playerZ, room } = input;
  if (disposed || pending || !attached || !portrait || !lifecycleReady || !playing
    || !key || expected !== key || ready !== key || activeKey !== key
    || ![9, 10, 11, 21, 99].includes(floor)
    || !Number.isFinite(playerX) || !Number.isFinite(playerZ) || !room?.traverse) return null;
  const walls: WallEvidence['walls'] = [];
  let invalid = false;
  room.traverse((node: any) => {
    const role = node.userData?.roomOccluder;
    if (!node.isMesh || !['front-wall', 'side-wall', 'back-wall'].includes(role)) return;
    const elements = node.matrixWorld?.elements;
    const fade = node.userData?.roomOcclusionOpacity;
    const materials = (Array.isArray(node.material) ? node.material : [node.material])
      .map((material: any) => ({ opacity: material?.opacity, depthTest: material?.depthTest, depthWrite: material?.depthWrite }));
    if (!Number.isFinite(node.id) || !Number.isFinite(elements?.[12]) || !Number.isFinite(elements?.[14])
      || !Number.isFinite(fade) || !materials.length || materials.some((m: any) => !Number.isFinite(m.opacity)
        || typeof m.depthTest !== 'boolean' || typeof m.depthWrite !== 'boolean')) {
      invalid = true; return;
    }
    walls.push({ id: node.id, role, x: elements[12], z: elements[14], fade, materials });
  });
  return invalid ? null : { floor, key, playerX, playerZ, walls };
}
