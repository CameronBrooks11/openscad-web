# ADR 0011 — No cross-kind cancellation

**Status:** Accepted (#355). Replaces the priority rule described in
`compile-lifecycle.md` since 7d30cb0.

## Context

`WasmWorkerBackend.spawn` cancelled every pending job whose priority
(`syntax < preview < render < export`) was lower than the incoming job's. The
worker runs jobs one at a time in FIFO order, so priority never reordered
anything: its only effect was to drop jobs. Every case it covered dropped work
that was still needed:

- a preview or render dropped a pending param pass, so a published customizer
  showed its model beside an empty parameter panel whenever the param job was
  still queued 1000 ms after load (cold cache, slow WASM load; #355);
- a preview or render dropped a pending syntax check, losing that revision's
  diagnostics;
- an export dropped a pending preview, so the viewer kept an older revision's
  geometry, against the stated intent of the export delayable.

The rule also guarded nothing the rest of the pipeline does not already guard.
Each delayable supersedes its own older call, so the queue holds at most one
live job per delayable, and stale results are dropped by the scheduler, the
per-kind sequence guards, the source revision and the worker generation.

Three earlier changes worked around the rule instead of removing it: 45c08df
deferred the boot syntax check (the rule then had syntax highest), 7d30cb0
inverted the priorities, and #357 awaited the boot param pass before the boot
render.

## Decision

A job never cancels a pending job of another kind. Supersession happens only
inside a delayable. The job kind sets only the execution budget.

## Consequences

- A param pass, syntax check or preview submitted before a job of another kind
  completes. The worker may run one extra short job before a later one; with at
  most three live delayables per session, the queue stays bounded.
- `Superseded by higher-priority job` is no longer produced; `Cancelled` is the
  only expected cancellation message.
- Covered by `src/runner/__tests__/cross-kind-cancellation.test.ts` and, through
  `Model.setProject`, `src/state/__tests__/published-boot.test.ts`.
