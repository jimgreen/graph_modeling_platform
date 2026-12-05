# SDD ledger — plan: docs/superpowers/plans/2026-12-03-plugin-directory-toolbar.md

Pre-flight: Task 1 produces independent plugin entry points and Panel contracts consumed by Tasks 2-4; Task 2 produces loaded descriptors consumed by Task 3; Task 3 produces host toolbar/modal consumed by Task 4. Ruling: keep shared PluginHost/manager in src/plugins root while moving business implementations only, because the spec explicitly separates shared infrastructure and business plugin directories; cost if wrong: directory contract would be too strict and duplicate runtime code.

Task 1: complete (commit 89f662c2, tests: pnpm tsc --noEmit + pnpm vitest run src/plugins/extensionRegistry.test.ts src/plugins/pluginManager.test.ts src/plugins/customTopologyValidation.test.ts src/plugins/stateEstimation.test.ts src/measurements.stateEstimation.test.ts → 7/7 passed; directory contract → 1/1 passed)
Task 2: complete (commits 89f662c2/02d13b67; manager stores renderPanel, listLoadedPlugins returns stable toolbar order descriptors, unload removes descriptor; pluginManager.test.ts → 4 passed)
Task 3: complete (commit 02d13b67; PluginFloatingToolbar, PluginPanelModal, App/appView/styles wiring; toolbar/manager/appView regression → 109 passed; tsc passed)
Task 4: complete (commit 47508295; state-estimation and topology-validation panels use their own Modal scope, manifests are single-source exports, panel contract → 2 passed; tsc passed)
Task 5: complete (commits c2db90cb, dc48a395, 5b244dc1; architecture index and ledger updated; `pnpm tsc --noEmit` passed; `pnpm build` passed with existing >500 kB chunk warning; focused plugin/app regression 112 passed; full Vitest 630 files passed, 6 failed, 7 skipped / 13,883 passed, 6 failed, 37 skipped. Six failures are pre-existing repository contracts: apiPath `/export/${format}`, spaceCache whitelist null, routable-line context guard, frontend export `/webgrp` URL expectation, frontend export POST call map, and explicit-any threshold was fixed by 5b244dc1 and passes in focused check.)

Implementation commits: 89f662c2, 02d13b67, 47508295, c2db90cb, dc48a395, 5b244dc1.
