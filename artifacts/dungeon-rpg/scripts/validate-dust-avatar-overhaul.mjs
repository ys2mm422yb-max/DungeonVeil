import { readFile } from 'node:fs/promises';

const paths = {
  retention: '../src/game/runRetention.ts',
  currency: '../src/game/metaCurrency.ts',
  economy: '../src/game/equipmentUpgradeEconomy.ts',
  inventory: '../src/components/screens/VeilChamberScreenV4.tsx',
  quests: '../src/components/DailyQuestPanel.tsx',
  relics: '../src/game/veilRelics.ts',
  bundle: '../src/game/persistentSaveBundle.ts',
  worldBossReward: '../src/game/worldBossRewardLocal.ts',
  worldBossMigration: '../../../supabase/migrations/20260713033000_add_social_profiles_worldboss_rewards.sql',
  expansion: '../src/game/profileCosmeticsExpansion.ts',
  portrait: '../src/components/ProfileAvatarPortrait.tsx',
  badge: '../src/components/ProfileBadge.tsx',
  profile: '../src/components/PlayerProfilePanel.tsx',
  social: '../src/components/SocialIdentityCard.tsx',
  publicProfile: '../src/components/PlayerProfileCard.tsx',
};

const entries = await Promise.all(Object.entries(paths).map(async ([key, path]) => [key, await readFile(new URL(path, import.meta.url), 'utf8')]));
const files = Object.fromEntries(entries);
const baseAvatarIds = ['ranger', 'ember', 'frost', 'warden', 'sigil', 'veil', 'ash-mask', 'demon-eye', 'rune-bow', 'worldboss-seal', 'night-watch', 'arcane-eye'];
const expandedAvatarIds = ['frost-skull', 'sentinel-helm', 'veil-crystal', 'boss-crown', 'void-phoenix'];
const avatarIds = [...baseAvatarIds, ...expandedAvatarIds];

// Rewards now couple authoritative Solo/daily wallet receipts to their dust in one save.
// Keep the legacy non-Solo Hunt and relic grants and bind the actual caller, not an arbitrary matching string.
const functionBody = (name, next) => {
  const start = files.retention.indexOf('function ' + name + '(');
  const end = files.retention.indexOf('function ' + next + '(', start + 1);
  return start >= 0 && end > start ? files.retention.slice(start, end) : '';
};
const dailyGrant = functionBody('claimCompletedDailies', 'mutateProfile');
const soloHuntGrant = functionBody('claimSoloHunt', 'handleRoomEntry');
const dailyDustReceipt = dailyGrant.includes('if (paid.includes(task.id))')
  && dailyGrant.includes('!isCanonicalDailyRewardDate(profile.daily.date) || profile.daily.date !== localDateKey()')
  && /meta\.dailyRewardReceipt = \{ date: profile\.daily\.date, taskIds: \[\.\.\.paid, task\.id\] \};\s*meta\.dust \+= task\.reward;\s*saveMetaProgression\(meta\);/.test(dailyGrant);
const soloHuntDustReceipt = soloHuntGrant.includes('meta.currentRunId !== schedule.runId')
  && soloHuntGrant.includes('receipt.floors.includes(plan.floor)')
  && /meta\.huntRewardReceipt = \{ runId: schedule\.runId, chapter: schedule\.chapter, floors: \[\.\.\.floors, plan\.floor\] \};\s*meta\.dust \+= amount;\s*saveMetaProgression\(meta\);/.test(soloHuntGrant);

const checks = [
  [files.retention.includes('currencyVersion: 2'), 'retention profile has no versioned currency migration'],
  [files.retention.includes('if (parsed.currencyVersion !== 2)') && files.retention.includes('migrateLegacySigilsToDust(legacySigils)'), 'legacy sigils are not migrated 1:1 into dust'],
  [files.retention.indexOf('localStorage.setItem(STORAGE_KEY, JSON.stringify(profile))') < files.retention.indexOf('migrateLegacySigilsToDust(legacySigils)'), 'migration does not persist its marker before granting dust'],
  [files.currency.includes('meta.dust += value') && files.currency.includes('saveMetaProgression(meta)'), 'shared dust grant does not persist into meta progression'],
  [files.bundle.includes('number(meta.dust) * 100') && files.bundle.includes('number(retention.sigils) * 100'), 'old sigils and migrated dust do not carry equal cloud conflict weight'],
  [!files.retention.includes('profile.sigils +=') && !files.retention.includes('Schleier-Siegel'), 'run rewards still grant or name Veil Sigils'],
  [!files.quests.includes('profile.sigils') && !files.quests.includes("'Siegel'") && !files.quests.includes("'Sigils'"), 'quest board still exposes the removed sigil wallet'],
  [files.quests.includes('loadMetaProgression().dust') && files.quests.includes("'Schleierstaub'") && files.quests.includes("'Veil Dust'"), 'quest board does not display Veil Dust'],
  [dailyDustReceipt && soloHuntDustReceipt && files.retention.includes('const earnedHunt = isHunt && (!engine.usesSoloEquipmentReconciliation || claimSoloHunt(engine, state, enemy, huntReward));') && files.retention.includes('if (!engine.usesSoloEquipmentReconciliation) grantMetaDust(huntReward)') && files.retention.includes('grantMetaDust(dustReward)'), 'daily, hunt or relic rewards do not all grant dust with the required receipt and legacy routing'],
  [files.worldBossMigration.includes('v_dust integer') && files.worldBossMigration.includes("'dust', v_dust") && files.worldBossReward.includes('meta.dust += dust'), 'world-boss rewards are not connected to Veil Dust'],
  [files.relics.includes('50 % mehr Schleierstaub') && files.relics.includes('50% more Veil Dust') && files.retention.includes("activeRelic === 'night-hunt-sigil' ? 1.5 : 1"), 'Night Hunt relic text and real dust multiplier disagree'],
  [files.economy.includes('dust: 120') && files.economy.includes('dust: 4200') && files.economy.includes('dust: 7200') && files.economy.includes('dust: 12500'), 'equipment upgrades do not contain the V4 rarity-based dust costs'],
  [files.inventory.includes('data-testid="equipment-upgrade-costs"') && files.inventory.includes('grid-cols-3'), 'inventory does not visibly separate all three upgrade resources'],
  [expandedAvatarIds.every(id => files.expansion.includes(`id: '${id}'`)), 'expanded cosmetic collection contains an unaccounted avatar'],
  [avatarIds.every(id => files.portrait.includes(`${id}:`) || files.portrait.includes(`'${id}':`)), 'portrait theme map does not cover every base and expanded avatar id'],
  [files.portrait.includes('THEMES[avatarId] ?? THEMES.ranger'), 'future or malformed avatar ids have no safe portrait fallback'],
  [files.portrait.includes('<svg') && files.portrait.includes('ProfileAvatarPortrait'), 'avatars are not rendered as reusable vector portraits'],
  [files.badge.includes('<ProfileAvatarPortrait'), 'main-menu profile badge still uses an emoji avatar'],
  [files.profile.includes('<ProfileAvatarPortrait') && files.profile.match(/<ProfileAvatarPortrait/g)?.length >= 2, 'own profile header and avatar collection do not both use portraits'],
  [files.social.includes('<ProfileAvatarPortrait'), 'friend and guild identity cards still use emoji avatars'],
  [files.publicProfile.includes('<ProfileAvatarPortrait'), 'public friend profile still uses an emoji avatar'],
];

const failures = checks.filter(([ok]) => !ok).map(([, message]) => message);
if (failures.length) {
  console.error(`Dust/avatar overhaul audit failed with ${failures.length} error(s):`);
  failures.forEach(message => console.error(`  - ${message}`));
  process.exit(1);
}

console.log('Dust/avatar overhaul audit passed: migration preserves cloud weight, rewards feed Veil Dust, V4 upgrades consume three resources and all profile avatars use safe vector portraits.');
