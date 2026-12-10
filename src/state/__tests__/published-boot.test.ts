// #355, end to end: a published customizer loads its project through
// setProject(), which debounces the param pass (300 ms) and the preview
// (1000 ms). On a cold cache the param job is still queued when the preview is
// submitted. It must survive, so the customizer panel fills. Runs the real
// Model -> CompileCoordinator -> delayables -> WasmWorkerBackend stack against
// a scripted worker.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Model } from '../model.ts';
import { defaultModelColor, defaultSourcePath } from '../initial-state.ts';
import type { State } from '../app-state.ts';

vi.mock('../../io/import_off.ts', () => ({ parseOff: vi.fn() }));

type Compile = { type: 'compile'; id: string; args: string[]; revision?: number };

// Holds every compile until the test answers it; records cancels.
class ScriptedWorker {
  static last: ScriptedWorker | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  readonly compiles: Compile[] = [];
  readonly cancels: string[] = [];
  constructor() {
    ScriptedWorker.last = this;
  }
  postMessage(msg: { type: string; id?: string }): void {
    if (msg.type === 'compile') this.compiles.push(msg as Compile);
    if (msg.type === 'cancel') this.cancels.push(msg.id!);
  }
  answerParam(job: Compile, parameterSet: unknown): void {
    const bytes = new TextEncoder().encode(JSON.stringify(parameterSet));
    this.onmessage?.({ data: { type: 'started', id: job.id } } as MessageEvent);
    this.onmessage?.({
      data: {
        type: 'result',
        id: job.id,
        exitCode: 0,
        outputs: [['out.json', bytes]],
        mergedOutputs: [],
        elapsedMillis: 1,
        revision: job.revision,
      },
    } as MessageEvent);
  }
  terminate(): void {}
}

const isParam = (c: Compile) => c.args.some((a) => a.includes('param'));

function createTestState(): State {
  return {
    params: {
      activePath: defaultSourcePath,
      sources: [{ kind: 'text', path: defaultSourcePath, content: 'cube(10);' }],
      features: [],
      exportFormat2D: 'svg',
      exportFormat3D: 'stl',
    },
    view: {
      layout: {
        mode: 'multi',
        editor: true,
        viewer: true,
        customizer: false,
      } as State['view']['layout'],
      color: defaultModelColor,
      showAxes: true,
      lineNumbers: false,
    },
  };
}

describe('published customizer boot (#355)', () => {
  beforeAll(() => {
    (globalThis as unknown as Record<string, unknown>).Worker = ScriptedWorker;
  });
  afterAll(() => {
    delete (globalThis as unknown as Record<string, unknown>).Worker;
  });
  beforeEach(() => {
    vi.useFakeTimers();
    ScriptedWorker.last = null;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fills parameterSet when the param job is still queued as the preview is submitted', async () => {
    const fs = {
      readFileSync: vi.fn(() => new Uint8Array(0)),
      writeFile: vi.fn(),
      isFile: vi.fn(() => false),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const model = new Model(fs as any, createTestState());

    model.setProject(
      [{ path: 'main.scad', content: '/* [Size] */\nsize = 10;\ncube(size);' }],
      'main.scad',
    );
    await vi.advanceTimersByTimeAsync(1100);

    const worker = ScriptedWorker.last!;
    const param = worker.compiles.find(isParam);
    const preview = worker.compiles.find((c) => !isParam(c));
    expect(param).toBeDefined();
    expect(preview).toBeDefined(); // both submitted; the worker has answered neither

    expect(worker.cancels).not.toContain(param!.id);

    const parameterSet = {
      title: 'main',
      parameters: [{ name: 'size', type: 'number', initial: 10, group: 'Size', caption: '' }],
    };
    worker.answerParam(param!, parameterSet);
    await vi.advanceTimersByTimeAsync(0);

    expect(model.state.parameterSet).toEqual(parameterSet);
  });

  // #360: a project load is not an edit, so its first compile skips the edit
  // debounce (param 300 ms, preview 1000 ms). The param pass goes first.
  it('submits the param pass, then the preview, as soon as a project loads', async () => {
    const fs = {
      readFileSync: vi.fn(() => new Uint8Array(0)),
      writeFile: vi.fn(),
      isFile: vi.fn(() => false),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const model = new Model(fs as any, createTestState());

    model.setProject([{ path: 'main.scad', content: 'cube(10);' }], 'main.scad');
    await vi.advanceTimersByTimeAsync(10);

    const kinds = ScriptedWorker.last?.compiles.map((c) => (isParam(c) ? 'param' : 'render'));
    expect(kinds).toEqual(['param', 'render']);
  });
});
