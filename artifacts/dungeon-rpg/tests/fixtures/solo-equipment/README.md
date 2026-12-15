# Synthetic QA profiles serialized by the old game

The original in-browser saves were produced by the public target tree at b655001ce0ad179f7a024ef436f300acc45ba1d1. These are isolated test profiles, not copies of a player's save. Only the save and equipment-related local metadata are retained. The test name is standardized, and the original profile IDs, browser data, account state, side-progression and logs are omitted.

- fresh-restart: Fresh solo, Room 1. Old restart captures raw starter base of 100 max HP and 10 attack. One application on resume is correct: 118 max HP and 14 attack.
- later-restart: Real menu and touch restart in Room 11 after a previously achieved gift. Old restart already carries the equipment bonuses and the gift. Applying them again is wrong.
- pending-gift: Real Room 10 completion had already saved current equipment, but Room 11's gift was not chosen. The pending choice must reopen and be awarded once without reapplying equipment.

The later two fixtures came from an accelerated combat probe, so elevated HP is intentional. The test asserts the exact before/after totals and takes real browser snapshots; it is not an encounter balance test. No network account is needed.
