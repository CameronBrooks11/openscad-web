// #355: a job of one kind must never cancel a pending job of another kind. The
// worker runs jobs FIFO, so a cross-kind cancel never reorders anything: it only
// drops work that is still needed (a param pass, a syntax check, a preview).
// Same-kind supersession lives in the per-kind delayables, not the backend.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WasmWorkerBackend, type OpenSCADInvocation } from '../openscad-runner.ts';

// A worker that never answers, so every submitted job stays pending.
class SilentWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  readonly posted: { type: string; id?: string }[] = [];
  static last: SilentWorker | null = null;
  constructor() {
    SilentWorker.last = this;
  }
  postMessage(msg: { type: string; id?: string }): void {
    this.posted.push(msg);
  }
  terminate(): void {}
}

const INVOCATION: OpenSCADInvocation = { mountArchives: false, args: ['x.scad'] };

describe('WasmWorkerBackend cross-kind scheduling (#355)', () => {
  beforeAll(() => {
    (globalThis as unknown as Record<string, unknown>).Worker = SilentWorker;
  });
  afterAll(() => {
    delete (globalThis as unknown as Record<string, unknown>).Worker;
  });

  it('a later preview, render or export leaves every pending job of another kind queued', async () => {
    const backend = new WasmWorkerBackend();
    const settled: string[] = [];
    const track = (kind: string, p: Promise<unknown>) =>
      p.then(
        () => settled.push(`${kind}:resolved`),
        (e: Error) => settled.push(`${kind}:${e.message}`),
      );

    const jobs = [
      track(
        'syntax',
        backend.spawn(INVOCATION, () => {}, 'syntax'),
      ),
      track(
        'preview',
        backend.spawn(INVOCATION, () => {}, 'preview'),
      ),
      track(
        'render',
        backend.spawn(INVOCATION, () => {}, 'render'),
      ),
      track(
        'export',
        backend.spawn(INVOCATION, () => {}, 'export'),
      ),
    ];
    await Promise.resolve();

    expect(settled).toEqual([]);
    expect([...backend.pending.keys()]).toEqual(['1', '2', '3', '4']);
    expect(SilentWorker.last!.posted.filter((m) => m.type === 'cancel')).toEqual([]);

    backend.dispose();
    await Promise.allSettled(jobs);
  });
});
