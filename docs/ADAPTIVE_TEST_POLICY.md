# Adaptive risk-based testing policy

This policy is mandatory for every Dungeon Veil pull request except the protected historical asset PR #315. It complements, and never weakens, issue acceptance criteria, existing tests, review requirements, or the immutable rules in `AGENTS.md` and Issue #376.

## Goal

Choose the smallest **sufficient** exact-head test and evidence matrix that proves every acceptance criterion and covers every plausible regression surface. Tests are selected from the actual change, affected code paths, user-visible behavior, data flow, supported devices, and known failure history—not from a fixed one-size-fits-all checklist.

Adaptive selection means relevance and precision. It never means fewer checks merely to save time.

## Immutable quality floor

- Playwright retries remain `0`.
- Never weaken, remove, bypass, or relabel a relevant test, assertion, coverage rule, threshold, timeout, acceptance criterion, review requirement, or user rejection.
- Explicit task requirements remain mandatory even when a smaller generic matrix would otherwise be sufficient.
- A relevant red, cancelled, stale, or missing check cannot be reclassified as irrelevant after failure.
- `main`, PR #315, auto-merge, branch deletion, force-push, reset, and temporary Actions used as patch transport remain outside the permitted workflow.

## Mandatory test-plan record

Before implementation is considered complete, the PR body must contain the structured block from `.github/PULL_REQUEST_TEMPLATE.md` and document:

- risk level;
- affected domains and changed surfaces;
- affected modes, menus, rooms, states, devices, and browsers;
- one-to-one mapping from every acceptance criterion to a concrete automated check or evidence item;
- selected checks and why they are sufficient;
- selected evidence and why it proves the visible or runtime behavior;
- any broad check not selected and a technical reason it is irrelevant;
- escalation triggers that would expand the matrix;
- independent verifier decision.

A relevant red, cancelled, stale, or missing check cannot be reclassified as irrelevant after failure. Fix the cause or expand the plan.

## Executable Product Autopilot selection

Product Autopilot is no longer intended to execute its complete browser-spec bundle on every pull request merely because one product file changed.

When Product Autopilot is selected for a PR, the implementer must add this additional PR-body block and list the exact Product specs that prove the changed contracts:

```md
<!-- product-autopilot-selection:start -->
### Selected Product Autopilot specs
- `tests/example.spec.mjs`

### Selection rationale
Explain which acceptance criterion each selected spec proves and why omitted Product specs are technically unrelated.
<!-- product-autopilot-selection:end -->
```

Rules:

- The selection is PR-specific and must follow the risk/acceptance mapping above.
- Missing selection fails closed to the historical full Product Autopilot suite; existing PRs therefore do not silently lose coverage.
- Target-branch Product Autopilot runs remain full-suite runs. Final Block 17 / Issue #429 certification remains fully comprehensive.
- Only known Product Autopilot specs may be selected. Invalid or empty declarations are errors.
- A directly relevant failed, cancelled, stale, missing, user-required, issue-required or review-required spec cannot be removed from the selection after the fact.
- Current failure history is part of relevance. If a spec exposed the active blocker on the current PR, it remains mandatory until the blocker is causally fixed and revalidated.
- Central browser/workflow changes still need a genuine browser journey; they are not proven only by metadata validation.
- The verifier independently compares the declared selection against the actual diff, issue requirements, failure history and evidence plan. It must expand understated selection before Ready.
- No selected test may be weakened to make a smaller set pass. Retries, assertions, thresholds, timeouts and evidence budgets stay unchanged.
- If the executable selector cannot safely interpret the declaration, it must use full coverage rather than silently skipping tests.

The purpose is to remove unrelated work, not relevant work. A spectator-only change should not spend time on Guild Raid, Run Gifts, unrelated upgrade prestige and chapter evidence unless those contracts are actually affected; a Guild Raid, Supabase, renderer or final-release change can still legitimately require broad coverage.

## Executable Full Game Regression selection

Full Game Regression resolves its PR breadth before any dependency installation, production build, or browser runner starts. The PR may request one mode with this exact block:

```md
<!-- full-game-regression-selection:start -->
### Requested Full Game Regression mode
`omit`

### Selection rationale
Explain why the exact base/head diff contains only allowlisted non-runtime contracts or documentation and why no binding Full Game Regression failure exists.
<!-- full-game-regression-selection:end -->
```

The executable selector, not prose alone, makes the final decision:

- `omit` is allowed only when the canonical adaptive-plan validator passes, GitHub-derived exact base/head changed files are non-empty and every file matches the narrow selector allowlist, and the trusted Full Game Regression history lookup reports no failed, cancelled, timed-out, stale, or action-required run for the PR.
- Missing, duplicated, malformed, contradictory, placeholder, or understated declarations fail closed to the historical Draft/Ready breadth.
- A valid explicit `full` request always retains full FGR, including Draft PRs with cancelled, failed, unknown history or an invalid adaptive plan. The exact receipt preserves those statuses and the separate plan gate still has to pass; a higher requested scope cannot silently fall back to fewer tests.
- An unavailable, incomplete, or ambiguous binding-history lookup fails closed. A historically relevant red, cancelled, stale, or missing gate remains mandatory after a fix.
- Out-of-scope runtime, UI, gameplay, renderer, WebGL, assets, browser specs/configuration, shared build/dependencies, workflow, selector and validator/policy changes fail closed. Draft PRs get the existing two-phone smoke and Ready PRs get the full four-device regression unless the focused allowlist below applies.
- Target-branch pushes and manual executions remain complete four-device runs.
- A valid explicit full Ready PR at any declared risk (low, medium, high or critical) with known binding history may use the complete Android-tablet A/B execution topology, never a focused/omitted or evidence-reuse route. Every prior conclusion must be success or a recognized binding conclusion (action_required, cancelled, failure, stale, timed_out), and at least one must be binding; unknown, mixed unrecognized or malformed history retains the stock full route. Its selection receipt retains the binding history and full mode. The same canonical required Android-tablet check succeeds only after both current-attempt cohorts complete successfully and the exact source-derived case union, each original report, build, last-run marker, chapter media and terminal proof match; on either failure the release remains held. Other device routes, target-branch and manual full coverage remain unchanged.
- Android-tablet representative chapter media is collected in two bounded independent cases on the same 25 original QA room destinations (12 and 13, with both Room 11 delayed captures in the first). The per-case 480-second limit, exact screenshot identities, renderer/respawn/paint assertions and zero retries remain. Uninterrupted Solo/Duo renderer continuity is still the separate complete-runtime contract; no natural traversal assertion is inferred from this representative QA fixture. No earlier one-case report can satisfy the new source catalog. 
- A successful `omit` produces a small exact-head JSON receipt containing the canonical base/head SHAs, resolved mode, reasons, adaptive-plan result, binding history, sorted changed-file list, and SHA-256 digest. It must not execute package installation, typecheck, production build, asset/social/room audits, Playwright installation, or browser jobs.
- The permanent selector self-test includes known safe contract-only shapes plus adversarial runtime, UI, asset, browser, shared-build, self-change, malformed-metadata, invalid-plan, binding-failure, and unknown-history fixtures.

Changing the selector or its workflow is itself critical workflow scope and can never use `omit`. A real safe-omit receipt must come from a later unchanged selector head on a genuinely allowlisted PR; fixture output is not a substitute for that live receipt.

### Smallest sufficient pre-merge tests

Pick the smallest automated coverage that proves the defect and affected behavior; do not capture unrelated rooms to satisfy a narrow change. Before widening an existing selector ask which shared path the diff can plausibly break. Do not repeatedly rerun the same timeout without a new comparison. A one-room fix covers that room and relevant entrance/exit transitions (for example 40→41→42). Several named rooms cover those rooms and affected transitions only. Run the entire room sweep only for plausible run-wide impact (such as common renderer, enemy AI, combat, and room transitions) or separate full certification.

- A fresh PR may request `focused` in the exact FGR selection block. The first allowlisted shape is only `WorldBossBattleScreenV4.tsx`, with valid medium/high boss plan, no shared renderer/backend/auth/economy/dependency files and confirmed unblocked history. For the known timed-out #544 payload, an identical component blob remains full even on a different PR. Renaming or relabeling unfinished work never resets its binding failure; changed failure lineage needs independent disposition before it can request focused. Declare the mode before opening or before promotion to Ready; a description-only edit is not evidence that CI ran again. The focused FGR job runs the existing World Boss scene/load, movement and dash check on all four portraits, not the Solo room tour.
- The focused job requires a distinct original active-arena screenshot taken after the existing movement/Dash assertions and before the historical final paint check. The real QA engine snapshot must report playing and positive HP immediately before and after the image; both controls must be visible and the result/submission overlay absent. The receipt binds those observations to the screenshot SHA-256. The final historical paint image is retained separately and cannot prove an active battle by itself. Independent visual review remains mandatory.
- FGR smoke is supplementary: add or cite a passing direct test of the actual change (for example mid-fight refresh, timer, reservation or result) and the minimum necessary affected-path or other selected gates. Neither the focused smoke nor changing the policy waives an unfinished check, substitutes for actual lifecycle proof or transfers proof to a different build.
- Release-path policy/CI edits, shared/global logic, unknown scope/history, and binding failures do not qualify. A new lane cannot retroactively clear already failed Ready evidence.
- Keep broad regression on existing target verification/manual runs and in the final certification; use scheduled suites for extra room/asset sweeps instead of adding arbitrary rooms to unrelated fresh PRs. Reuse an existing coverage mechanism, do not add a competing scheduler.

### Exact fixed-target merge-push tablet execution topology (candidate)

An actual non-forced, non-deleted, existing-branch merge push to the fixed integration/publication branch may use the same complete Android-tablet A/B topology. This is execution scheduling, not reuse, reduced coverage, or omission. Admission requires exact GitHub repository/event/ref, full non-PR selector receipt, event after = actual checkout SHA, before = actual first parent of an exactly two-parent merge, current tree/run/attempt, and exact original report metadata for the pushed merge commit. An invalid, unknown, manual, non-target or non-merge push stays with the original stock full lane. Only Android tablet uses this push topology; iPhone, Android phone and iPad retain stock full for target pushes. The canonical tablet check succeeds only after both current-attempt cohorts complete, all exact test identities (including existing platform-only skip) and original evidence match, chapter PNG manifest and terminal video/proof bind to the actual pushed merge SHA. The existing per-test assertions, retries=0, 65-minute cohort guard, evidence budgets and failure diagnostics remain unchanged. No source receipt or PR reuse eligibility is added. A fresh hosted exact-target proof is necessary to establish elapsed-time improvement.

### Exact unchanged evidence reuse (small and large changes)

Do not repeat a successful full or focused regression simply because an identical PR moves from Draft to Ready. The canonical expensive proof is the genuine exact merge-tree execution. Ordinary feature branch pushes are not an additional Full Game Regression trigger when the canonical PR check covers them; maintain the fixed target, manual/dedicated certification, and the reviewed critical-policy-validation exception.

- For the implemented full stock lane, produce immutable attempt-scoped source receipts from the actual successful run. Bind exact repository/PR/head/base/synthetic checkout/tree/parents, normalized accepted criteria, source workflow/test/lockfile and actual runner/build/index fingerprints, independent case discovery and every originally required artifact ID/digest. Source proof is never inferred from PR body claims or mutable PR associations.
- Ready still starts the named required workflow and fresh plan/static/Ready-only gates. Only after the complete explicitly scoped three-profile original bundle is independently verified and uploaded may those admitted iPhone, Android phone and iPad stock checks replace their pilot routes. The Android-tablet route is unchanged, and the current tablet canonical gate must pass its own tests; no tablet receipt is accepted by the three-profile bundle. Every current lane verifies exact current inputs and the original source receipt, then publishes a fresh current Ready assurance artifact. Only a successful final readback can replace its identical expensive browser test; otherwise execute the original selected full lane. If bundle discovery or upload fails before routing, existing pilot routes are retained.
- Any changed head/base/merge tree, actual build bytes, test case/skip configuration, runner or browser, plan criteria, absent/expired/mismatched evidence, unknown history/lineage, unresolved red/cancelled/stale/retry or critical workflow/policy change requires fresh applicable coverage. No original assertion, test timeout, zero-retry policy, selected original media or independent verifier requirement is removed.
- Keep target publication verification and full manual/final certification. Full-game reuse does not certify Product/Complete Runtime or actual native-device behavior. Apply the same exact-provenance method to other suites in reviewed follow-ups, never infer equivalence merely from identical titles.

## GitHub and Supabase maintenance

Adaptive testing does not reduce repository or backend hygiene.

- GitHub remains the durable source of truth for exact heads, PR/issue state, test plans, evidence, blockers and next operations.
- Dungeon Veil production Supabase is project `hfndwqfghyomwapqsked`. The DokoHilf project `efifbuqctylsujiauabg` must never be used for Dungeon Veil.
- Any Supabase migration, SQL, RPC, RLS policy, Realtime contract or Edge Function change must be represented by repository code where applicable and documented in the relevant PR/issue/#481 handoff; #376 remains the immutable historical archive.
- Backend documentation must include project ref, purpose, security impact, rollback/recovery path and production verification.
- After DDL/RLS/RPC changes, security/performance advisors and relevant logs/functions must be checked as applicable.
- Silent production-only database changes are not acceptable.

## Risk levels

### `low`

Documentation, process metadata, non-executable text, or a purely administrative change.

Minimum:

- focused structure, syntax, link, policy, or contract validation;
- no browser, game run, or four-device evidence unless the changed material affects executable behavior.

### `medium`

Localized nonvisual code or a bounded internal contract with no credible cross-system state, renderer, persistence, security, economy, or multiplayer impact.

Minimum:

- focused unit/contract/audit coverage;
- TypeScript and production build when the changed path participates in them;
- targeted integration coverage for the changed boundary.

### `high`

Visible UI, interaction, gameplay behavior, animation, asset presentation, mobile layout, touch handling, or a change with meaningful runtime coupling.

Minimum:

- focused journey or gameplay tests for the exact changed state;
- relevant static contracts, TypeScript, and production build;
- compact screenshots or videos that directly prove the acceptance criteria;
- the four supported portrait projects whenever browser engine, touch, layout, WebGL, renderer, or gameplay behavior can differ:
  - iPhone / WebKit;
  - Android phone / Chromium;
  - iPad portrait / WebKit;
  - Android tablet portrait / Chromium.

### `critical`

Security/auth, Supabase/RLS/RPC, persistence/cloud restore, economy/rewards, multiplayer/reconnect, world-boss rotation, shared navigation, renderer/WebGL lifecycle, global registries/spawn tables, deployment, or central workflows.

Minimum:

- all relevant focused, integration, recovery, idempotency, exact-head, and cross-device gates;
- reload/reconnect/restore/background/recovery cases that apply;
- Full Game Regression and Complete Runtime Evidence when the changed surface can affect their contracts;
- deployment verification when publication or build infrastructure is touched.

## Domain-based selection

The plan must name every affected domain. Use specific terms such as:

- `docs`, `process`, `workflow`;
- `menu`, `inventory`, `codex`, `localization`, `touch`, `layout`;
- `gameplay`, `rooms`, `enemy`, `boss`, `companion`, `equipment`, `upgrade-effects`;
- `renderer`, `webgl`, `animation`, `assets`, `performance`, `lifecycle`;
- `persistence`, `cloud`, `auth`, `supabase`, `economy`, `rewards`, `multiplayer`, `reconnect`, `deployment`.

A run test is required only when the change is visible or functional during a run, or when the implementation creates a plausible run regression. A menu-only change does not require arbitrary room coverage. A shared renderer, equipment, companion, combat-effect, or persistence change usually does.

## Selecting rooms, menus, and states

Choose scenarios that prove the changed contract:

- menu changes: the affected menu, entry/exit paths, fast taps, localization, reload, and relevant fallback states;
- enemy changes: rooms where each affected family actually spawns, plus Codex only when Codex shares the presentation contract;
- room changes: the changed rooms and boundary/transition rooms, not unrelated chapters;
- persistence changes: before save, after reload/continue, after cloud restore, and invalid/missing fallback;
- animation/effect changes: full motion cycle, transition, interruption, Reduced Motion, background/foreground, and recovery where applicable.

## Evidence selection

Evidence must prove acceptance criteria rather than generate a generic tour of the game.

- Keep artifacts small, separate, manifest-backed, and SHA-256-deduplicated under Issue #366.
- Capture only relevant states and transitions.
- Open every relevant hash-distinct screenshot, video, trace, or runtime artifact before visual acceptance.
- Static screenshots prove layout, model, text, and state.
- Videos prove motion, timing, lifecycle, transition, attack, recovery, or absence of stale effects.
- Traces and logs are required for diagnostic claims, not as a substitute for visible evidence.

## Upgrade-level example

For visual upgrade levels 3–5:

- compare levels 1–5 directly, with emphasis on 3, 4, and 5;
- test equipment menu, preview, main menu, companion collection, and run only where the product contract requires the effect to appear;
- use representative combat rooms unless global room or combat logic changed;
- include motion evidence for particle intensity and attachment behavior;
- include Reduced Motion, low-GPU/static fallback, and WebGL recovery when renderer effects are involved;
- use all four portrait projects because mobile renderer and layout behavior can differ.

## Escalation rules

Immediately raise the risk level or expand the matrix when:

- a selected check fails outside the expected narrow scope;
- changed files touch shared state, shared navigation, rendering, persistence, economy, multiplayer, deployment, or global data;
- evidence shows clipping, black frames, stale models, wrong language, wrong state, duplicated effects, or device-specific divergence;
- a review, issue, user report, or existing acceptance criterion requires broader coverage;
- implementation differs materially from the original plan.

## Verifier responsibility

The verifier independently checks the diff, issue, failure history, test-plan mapping, results, and opened evidence. It must reject or expand a plan that understates risk, omits an acceptance criterion, uses irrelevant evidence, or treats a relevant failure as optional.

Ready and merge require:

- valid structured test plan;
- all selected and all otherwise applicable required checks green on the unchanged exact head;
- accepted relevant evidence;
- no known defect, unresolved review requirement, or unmet criterion;
- Expected-Head merge protection and successful required deployment.
