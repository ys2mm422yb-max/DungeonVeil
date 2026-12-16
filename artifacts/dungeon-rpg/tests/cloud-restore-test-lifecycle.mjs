const teardownMarker = 'dungeon-veil-test-cloud-restore-old-document-pagehide';
const tearingDownCloudRestore = new WeakSet();

export function isObsoleteCloudRestoreLootError(page, message) {
  return tearingDownCloudRestore.has(page)
    && /^KayKit loot failed TypeError: Failed to fetch(?:\r?\n|$)/.test(message);
}

export async function waitForVerifiedCloudRestoreReload(page, restore) {
  let commits = 0;
  let outgoingPageSeen = false;
  const observeOutgoing = message => {
    if (commits !== 0 || message.type() !== 'debug' || message.text() !== teardownMarker) return;
    outgoingPageSeen = true;
    tearingDownCloudRestore.add(page);
  };
  const observeCommit = frame => {
    if (frame !== page.mainFrame()) return;
    commits++;
    tearingDownCloudRestore.delete(page);
  };
  page.on('console', observeOutgoing);
  page.on('framenavigated', observeCommit);
  try {
    await page.evaluate(marker => {
      window.addEventListener('pagehide', () => console.debug(marker), { once: true });
    }, teardownMarker);
    const committed = page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame() });
    await Promise.all([committed, restore()]);
    await page.waitForLoadState('domcontentloaded');
    if (!outgoingPageSeen || commits !== 1) {
      throw new Error('Expected the cloud restore fixture to leave the old document and commit exactly one replacement.');
    }
  } finally {
    tearingDownCloudRestore.delete(page);
    page.off('console', observeOutgoing);
    page.off('framenavigated', observeCommit);
  }
}
