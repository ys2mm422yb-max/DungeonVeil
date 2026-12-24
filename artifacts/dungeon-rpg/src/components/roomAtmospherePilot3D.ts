// Two-room art pilot. Reuses the existing architecture and environment owner;
// no gameplay, asset replacement, camera, renderer scale or additional lights.
const PILOT = {
  10: {
    // Tomb Guardian Hall: cool stone, restrained violet shadows, amber focus.
    background: 0x0d0a14, fog: 0x191323, fogNear: 27, fogFar: 54,
    ambient: 0xb5b0c1, sky: 0xb4afd4, ground: 0x17202b,
    key: 0xe6b77c, fill: 0x8062a5,
  },
  11: {
    // Crossing Cloister: moss and ancient slate, pale green warm focus.
    background: 0x101419, fog: 0x1e282c, fogNear: 29, fogFar: 57,
    ambient: 0xb6c1bb, sky: 0xaac6cc, ground: 0x151f1c,
    key: 0xc3cf9b, fill: 0x7f91ae,
  },
} as const;

// Owned, room-local material variants. Cached atlas/geometry/other rooms
// must remain untouched. Reuse each variant within this room and dispose once
// even when generic renderer traversal visits multiple cloned tiles/props.
const variants = new WeakMap<object, Map<string, WeakMap<object, any>>>();
const isPilot = (room: number) => room === 10 || room === 11;
type Tone = readonly [number, number, number, number];
const stoneFloor: Record<number, Tone> = {
  10: [0.48, 0.50, 0.78, 0.82],
  11: [0.49, 0.68, 0.66, 0.82],
};
const stoneWall: Record<number, Tone> = {
  10: [0.78, 0.75, 0.91, 0.76],
  11: [0.72, 0.86, 0.80, 0.76],
};
function tune(material: any, tone: Tone) {
  if (!material?.color) return;
  material.color.r *= tone[0];
  material.color.g *= tone[1];
  material.color.b *= tone[2];
  if (typeof material.roughness === 'number') material.roughness = Math.max(material.roughness, tone[3]);
  // Never change map, emissive, transparency, depth, shadow or texture data.
}
function variant(owner: object, source: any, key: string, tone: Tone) {
  if (!source?.clone || !source.color) return source;
  let map = variants.get(owner);
  if (!map) { map = new Map(); variants.set(owner, map); }
  let byMaterial = map.get(key);
  if (!byMaterial) { byMaterial = new WeakMap(); map.set(key, byMaterial); }
  const cached = byMaterial.get(source);
  if (cached) return cached;
  const local = source.clone();
  // Cached source has its own persistent marker/no-op dispose; a new local
  // material must not inherit that marker or dispose its borrowed texture map.
  delete local.userData.kayKitPersistent;
  tune(local, tone);
  const destroy = local.dispose.bind(local);
  let disposed = false;
  local.dispose = () => { if (!disposed) { disposed = true; destroy(); } };
  byMaterial.set(source, local);
  return local;
}
function paintOwnedVariant(owner: object, object: any, key: string, tone: Tone) {
  object?.traverse?.((node: any) => {
    if (!node.isMesh || !node.material) return;
    if (node.userData.roomPilotMaterialVariant === key) return;
    const clone = (source: any) => variant(owner, source, key, tone);
    node.material = Array.isArray(node.material) ? node.material.map(clone) : clone(node.material);
    node.userData.roomPilotMaterialVariant = key;
  });
}
export function paintRoomPilotFloor(owner: object, object: any, room: number) {
  if (!isPilot(room)) return;
  paintOwnedVariant(owner, object, 'floor:' + room, stoneFloor[room]);
}
export function paintRoomPilotWall(object: any, room: number) {
  if (!isPilot(room)) return;
  // Must run only after tagOccluder cloned each wall mesh material and bound
  // the existing fade callback to those clones. Do not replace them.
  object?.traverse?.((node: any) => {
    if (!node.isMesh || !node.userData?.roomOccluder || node.userData.roomPilotWallTint) return;
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of mats) {
      if (material?.userData?.roomBaseOpacity !== undefined) tune(material, stoneWall[room]);
    }
    node.userData.roomPilotWallTint = true;
  });
}
const HALLOWEEN = 'halloween/KayKit_HalloweenBits_1.0_FREE/Assets/gltf/';
const DUNGEON = 'dungeon/KayKit_DungeonRemastered_1.1_FREE/Assets/gltf/';
export function paintRoomPilotFocal(owner: object, object: any, room: number, model: string) {
  if (!isPilot(room)) return;
  let tone: Tone | null = null;
  let key = '';
  if (room === 10 && ['coffin', 'grave_A', 'grave_B', 'grave_A_destroyed'].some(name => model === HALLOWEEN + name + '.gltf')) {
    tone = [0.83, 0.82, 1.0, 0.66]; key = 'memorial';
  } else if (model === HALLOWEEN + 'candle_triple.gltf'
    || (room === 10 && model === DUNGEON + 'sword_shield_gold.gltf')) {
    // Actual props use a single texture atlas: warmth is material tint, not
    // fabricated flame-only emissive or a glowing entire prop.
    tone = [1.0, 0.86, 0.62, 0.60]; key = 'aged-brass-candle';
  } else if (room === 11 && model === HALLOWEEN + 'shrine_candles.gltf') {
    tone = [1.0, 0.93, 0.71, 0.64]; key = 'shrine';
  } else if (room === 11 && model === DUNGEON + 'column.gltf') {
    tone = [0.72, 0.82, 0.93, 0.72]; key = 'cloister-column';
  }
  if (tone) paintOwnedVariant(owner, object, 'focal:' + room + ':' + key, tone);
}

// One 64 KiB static RGBA art texture replaces the V1 vignette (same plane,
// one draw, no additive/pulse/ring). Low-opacity darker edges retain real
// tiled map detail. Muted engraved lines are distinct from moving red/gold
// danger cues. No walkability/geometry or collision changes.
export function makePilotFloorArtwork(THREE: any, room: number) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const base = room === 10 ? [25, 21, 37] : [23, 34, 34];
  const ink = room === 10 ? [115, 93, 139] : [103, 133, 125];
  const trim = room === 10 ? [142, 117, 78] : [139, 158, 133];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + .5) / size * 24 - 12;
      const pz = 16 - (y + .5) / size * 32;
      const edge = Math.min(1, Math.hypot(px / 12, pz / 16) / Math.SQRT2);
      let color = base;
      let alpha = Math.round(255 * (.055 + .19 * edge * edge));
      if (room === 10) {
        // Pair of engraved memorial slabs around the authored side coffins
        // (x ±7.2,z -.4). Small line/frame only, far from the open boss lane.
        const mx = Math.abs(px) - 7.2, mz = pz + .4;
        const within = Math.abs(mx) < 1.3 && Math.abs(mz) < 1.82;
        if (within && ((Math.abs(Math.abs(mz) - 1.65) < .15 && Math.abs(mx) < 1.12)
          || (Math.abs(Math.abs(mx) - 1.08) < .12 && Math.abs(mz) < 1.38))) {
          color = ink; alpha = 150;
        } else if (within && Math.abs(Math.abs(mz) - 1.25) < .14 && Math.abs(mx) < .48) {
          color = trim; alpha = 118;
        }
      } else {
        // Broken double border of existing cross-stone promenade, ends before
        // the central shrine/actor crossing. No ring, arrows or pulse.
        const long = Math.abs(Math.abs(px) - .85) < .15
          && ((pz > .65 && pz < 4.7) || (pz > -6 && pz < -3.2));
        const cross = Math.abs(Math.abs(pz + .4) - .74) < .15
          && Math.abs(px) > 1.5 && Math.abs(px) < 4.4;
        if (long || cross) { color = ink; alpha = 150; }
        else if (Math.abs(Math.abs(px) - 1.15) < .12 && Math.abs(pz - 4.35) < .15) { color = trim; alpha = 118; }
      }
      const i = (y * size + x) * 4;
      data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = alpha;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.name = 'RoomAtmospherePilotFloorArtwork' + room;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function buildRoomAtmospherePilot(THREE: any, root: any, room: number) {
  if (room !== 10 && room !== 11) return null;
  const driver = root.userData?.environmentDriver;
  const lights = root.userData?.architectureLights;
  // No competing environment writer and no partial change if ownership is
  // unavailable. Base theme supplies the full existing light set synchronously.
  if (!driver?.onBeforeRender || !Array.isArray(lights)
    || root.userData.roomAtmospherePilot) return null;
  const profile = PILOT[room];
  const previousEnvironment = root.userData.environment;
  const previousDriver = driver.onBeforeRender;
  const previousLights = lights.map((light: any) => ({
    light, color: light.color?.getHex?.(), ground: light.groundColor?.getHex?.(), intensity: light.intensity,
  }));

  // Match GameCanvasKayKit3D's current explicit mobile exposure floor. The
  // existing driver uses these same colors/exposure; no extra callback object.
  const exposure = 1.12;
  const background = new THREE.Color(profile.background);
  const fog = new THREE.Fog(profile.fog, profile.fogNear, profile.fogFar);
  root.userData.environment = { background: profile.background, fog: profile.fog, exposure };
  const writeEnvironment = (renderer: any, scene: any) => {
    scene.background = background;
    scene.fog = fog;
    renderer.toneMappingExposure = exposure;
  };
  driver.onBeforeRender = writeEnvironment;
  let pointIndex = 0;
  for (const light of lights) {
    if (light.isAmbientLight) {
      light.color.setHex(profile.ambient);
      light.intensity = Math.min(light.intensity, 0.26);
    } else if (light.isHemisphereLight) {
      light.color.setHex(profile.sky);
      light.groundColor.setHex(profile.ground);
      light.intensity = Math.min(light.intensity, 0.46);
    } else if (light.isPointLight) {
      light.color.setHex(pointIndex++ === 0 ? profile.key : profile.fill);
      // Recolor existing key/desktop portal lights only; no extra light or
      // increased intensity, range, falloff, shadow or per-frame animation.
    }
  }

  const group = new THREE.Group();
  group.name = 'RoomAtmospherePilot' + room;
  group.userData.noCollision = true;
  root.userData.roomAtmospherePilot = group;
  const artwork = makePilotFloorArtwork(THREE, room);
  const geometry = new THREE.PlaneGeometry(24, 32);
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff, opacity: 1, map: artwork, transparent: true,
    depthTest: true, depthWrite: false, blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
  // Room transitions call the group disposer, but renderer unmount also has
  // a generic material-only traversal. Release the owned texture on either path.
  let alphaDisposed = false;
  const disposeAlpha = () => {
    if (alphaDisposed) return;
    alphaDisposed = true;
    artwork.dispose();
  };
  material.addEventListener('dispose', disposeAlpha);
  const floor = new THREE.Mesh(geometry, material);
  floor.name = 'RoomAtmospherePilotEngravedFloor';
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.026;
  floor.renderOrder = -6;
  floor.castShadow = false;
  floor.receiveShadow = false;
  group.add(floor);

  let disposed = false;
  group.userData.dispose = () => {
    if (disposed) return;
    disposed = true;
    if (root.userData.roomAtmospherePilot === group) {
      delete root.userData.roomAtmospherePilot;
      root.userData.environment = previousEnvironment;
      if (driver.onBeforeRender === writeEnvironment) driver.onBeforeRender = previousDriver;
      for (const { light, color, ground, intensity } of previousLights) {
        if (color !== undefined) light.color?.setHex(color);
        if (ground !== undefined) light.groundColor?.setHex(ground);
        light.intensity = intensity;
      }
    }
    floor.removeFromParent();
    group.removeFromParent();
    geometry.dispose();
    material.dispose();
    disposeAlpha();
  };
  return group;
}
