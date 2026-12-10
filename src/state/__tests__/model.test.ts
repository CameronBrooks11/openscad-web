// T1 — Model state mutation unit tests
// Verifies that the correct runner functions are called (or not called) in
// response to state transitions.  No real BrowserFS or WASM runtime is used.

import { Model } from '../model.ts';
import { State } from '../app-state.ts';
import { defaultSourcePath, defaultModelColor } from '../initial-state.ts';
import { createOperationFailure } from '../../user-facing-errors.ts';

// ---------------------------------------------------------------------------
// Module mocks — must be declared before any imports
// ---------------------------------------------------------------------------

// Mock the heavy runner actions so no Worker / WASM is touched. The schedulers
// are created per service via factories now; each factory returns the same
// singleton handle so the single Model under test routes all calls through it.
// The handles are `mock`-prefixed so the hoisted vi.mock factory may close over
// them, and the tests inspect them directly (no import-from-actions needed).
const mockCheckSyntax = vi
  .fn()
  .mockReturnValue(
    vi.fn().mockResolvedValue({ logText: '', markers: [], parameterSet: undefined }),
  );
const mockRender = vi.fn().mockReturnValue(
  vi.fn().mockResolvedValue({
    outFile: new File(['content'], 'test.glb', { type: 'model/gltf-binary' }),
    logText: '',
    markers: [],
    elapsedMillis: 0,
  }),
);
vi.mock('../../runner/actions.ts', () => ({
  createSyntaxDelayable: () => mockCheckSyntax,
  createRenderDelayable: () => mockRender,
  // The Model also constructs ExportService, which creates its own export
  // scheduler; a no-op delayable is enough (these tests don't drive export).
  createRenderExportDelayable: () => vi.fn().mockReturnValue(vi.fn().mockResolvedValue({})),
}));

// Mock heavy IO that model.render() uses after a successful compile (avoided
// because the mock render resolves immediately but we still need the symbols).
vi.mock('../../io/import_off.ts', () => ({ parseOff: vi.fn() }));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal valid State without calling createInitialState (needs matchMedia). */
function createTestState(content = 'cube(10);'): State {
  return {
    params: {
      activePath: defaultSourcePath,
      sources: [{ kind: 'text', path: defaultSourcePath, content }],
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

/** Minimal FS stub — only the methods model.ts actually calls. */
const makeMockFs = () => ({
  readFileSync: vi.fn((_path: string) => new Uint8Array(0)),
  writeFile: vi.fn(),
  isFile: vi.fn(() => false),
});

/** Flush microtasks + one macrotask tick so async methods (processSource, checkSyntax…) resolve. */
async function nextTicks(n = 3) {
  for (let i = 0; i < n; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

// ---------------------------------------------------------------------------
// Test setup
// ---------------------------------------------------------------------------

let model: Model;
let mockFs: ReturnType<typeof makeMockFs>;
let stateHistory: State[];

beforeEach(() => {
  vi.clearAllMocks();

  // Stub browser globals that model.ts uses
  Object.defineProperty(global, 'URL', {
    value: { createObjectURL: vi.fn(() => 'blob:fake-url'), revokeObjectURL: vi.fn() },
    writable: true,
    configurable: true,
  });

  mockFs = makeMockFs();
  stateHistory = [];

  const state = createTestState();
  model = new Model(mockFs as unknown as FS, state, (s) => stateHistory.push(s), undefined);
});

// ---------------------------------------------------------------------------
// describe: render triggering
// ---------------------------------------------------------------------------

describe('Model — render triggering', () => {
  it('uses an immediate preview render during init', async () => {
    model.init();
    await nextTicks();

    expect(mockRender).toHaveBeenCalledTimes(1);
    const scheduledRender = mockRender.mock.results[0]?.value as
      ReturnType<typeof vi.fn> | undefined;
    expect(scheduledRender).toBeDefined();
    expect(scheduledRender).toHaveBeenCalledWith({ now: true });
  });

  it('submits the boot param pass, then the boot preview, both immediately (#360)', async () => {
    const order: string[] = [];
    const scheduledSyntax = vi.fn().mockImplementation(() => {
      order.push('syntax');
      return new Promise(() => {}); // never settles: the preview must not wait for it
    });
    mockCheckSyntax.mockReturnValueOnce(scheduledSyntax);
    const scheduledRender = vi.fn().mockImplementation(() => {
      order.push('render');
      return new Promise(() => {});
    });
    mockRender.mockReturnValueOnce(scheduledRender);

    model.init();
    await nextTicks(1);

    expect(order).toEqual(['syntax', 'render']);
    expect(scheduledSyntax).toHaveBeenCalledWith({ now: true });
    expect(scheduledRender).toHaveBeenCalledWith({ now: true });
  });

  it('does not re-render when only viewstate changes (showAxes, layout)', async () => {
    // Directly mutate a view-only field — processSource should NOT be triggered
    model.mutate((s) => {
      s.view.showAxes = false;
    });
    await nextTicks();
    expect(mockRender).not.toHaveBeenCalled();
    expect(mockCheckSyntax).not.toHaveBeenCalled();
  });

  it('triggers render when source content changes', async () => {
    model.source = 'sphere(5);';
    await nextTicks();
    expect(mockRender).toHaveBeenCalled();
    const scheduledRender = mockRender.mock.results[0]?.value as
      ReturnType<typeof vi.fn> | undefined;
    expect(scheduledRender).toBeDefined();
    expect(scheduledRender).toHaveBeenCalledWith({ now: false });
  });

  it('triggers syntax check when source changes', async () => {
    model.source = 'sphere(5);';
    await nextTicks();
    expect(mockCheckSyntax).toHaveBeenCalled();
  });

  it('does not trigger render when new source is empty', async () => {
    model.source = '';
    await nextTicks();
    expect(mockRender).not.toHaveBeenCalled();
  });

  it('ignores source writes to a binary local asset (no conversion to text) (#153)', async () => {
    // Make a binary asset the active source.
    model.mutate((s) => {
      s.params.sources = [{ kind: 'local', path: '/home/part.stl' }];
      s.params.activePath = '/home/part.stl';
    });
    mockRender.mockClear();

    model.source = 'cube(1);'; // a stray edit must not stick
    await nextTicks();

    const active = model.state.params.sources.find((s) => s.path === '/home/part.stl');
    expect(active?.kind).toBe('local'); // still binary, not converted to text
    expect('content' in (active ?? {})).toBe(false);
    expect(mockRender).not.toHaveBeenCalled();
  });

  it('triggers render when activePath changes via openFile', async () => {
    // Pre-populate the second source so openFile can switch to it
    model.mutate((s) => {
      s.params.sources = [
        ...s.params.sources,
        { kind: 'text', path: '/home/other.scad', content: 'cylinder(5,3);' },
      ];
    });
    vi.clearAllMocks(); // reset call counts after the above mutation

    model.openFile('/home/other.scad');
    await nextTicks();
    expect(mockRender).toHaveBeenCalled();
  });

  it('uses svg render format for non-scad 2D resources', async () => {
    model.mutate((s) => {
      s.params.sources = [
        ...s.params.sources,
        {
          kind: 'text',
          path: '/home/image.svg',
          content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        },
      ];
    });
    vi.clearAllMocks();

    model.openFile('/home/image.svg');
    await nextTicks();

    expect(mockRender).toHaveBeenCalled();
    const firstRenderArgs = mockRender.mock.calls[0]?.[0];
    expect(firstRenderArgs.renderFormat).toBe('svg');
  });

  it('uses the selected 2D export format for non-scad 2D resources', async () => {
    model.mutate((s) => {
      s.params.exportFormat2D = 'dxf';
      s.params.sources = [
        ...s.params.sources,
        {
          kind: 'text',
          path: '/home/image.svg',
          content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        },
      ];
    });
    vi.clearAllMocks();

    model.openFile('/home/image.svg');
    await nextTicks();

    expect(mockRender).toHaveBeenCalled();
    const firstRenderArgs = mockRender.mock.calls[0]?.[0];
    expect(firstRenderArgs.renderFormat).toBe('dxf');
  });
});

// ---------------------------------------------------------------------------
// describe: setVar
// ---------------------------------------------------------------------------

describe('Model — setVar', () => {
  it('updates vars in state', () => {
    model.setVar('size', 20);
    expect(model.state.params.vars).toEqual({ size: 20 });
  });

  it('triggers a preview render when a var changes', async () => {
    model.setVar('size', 20);
    await nextTicks();
    expect(mockRender).toHaveBeenCalled();
    // Should be called with isPreview: true
    const renderCall = mockRender.mock.calls[0][0];
    expect(renderCall.isPreview).toBe(true);
  });

  it('also triggers render when var is set to a different value', async () => {
    model.setVar('size', 10);
    vi.clearAllMocks();
    model.setVar('size', 20);
    await nextTicks();
    expect(mockRender).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// describe: format changes
// ---------------------------------------------------------------------------

describe('Model — format changes', () => {
  it('setFormats updates exportFormat3D in state', () => {
    model.setFormats(undefined, 'off');
    expect(model.state.params.exportFormat3D).toBe('off');
  });

  it('setFormats updates exportFormat2D in state', () => {
    model.setFormats('dxf', undefined);
    expect(model.state.params.exportFormat2D).toBe('dxf');
  });

  it('does not trigger render on 3D format-only change', async () => {
    // the new format is used on the next user-initiated render.
    model.setFormats(undefined, 'off');
    await nextTicks();
    expect(mockRender).not.toHaveBeenCalled();
  });

  it('triggers an immediate preview render when the active 2D export format changes', async () => {
    model.mutate((s) => {
      s.is2D = true;
    });
    vi.clearAllMocks();

    model.setFormats('dxf', undefined);
    await nextTicks();

    expect(mockRender).toHaveBeenCalledTimes(1);
    const renderCall = mockRender.mock.calls[0]?.[0];
    expect(renderCall.renderFormat).toBe('dxf');
    const scheduledRender = mockRender.mock.results[0]?.value as
      ReturnType<typeof vi.fn> | undefined;
    expect(scheduledRender).toHaveBeenCalledWith({ now: true });
  });
});

// ---------------------------------------------------------------------------
// describe: expected cancellation handling
// ---------------------------------------------------------------------------

describe('Model — expected cancellation handling', () => {
  it('does not surface expected syntax cancellations as errors', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockCheckSyntax.mockReturnValueOnce(vi.fn().mockRejectedValue(new Error('Cancelled')));

    await model.checkSyntax();

    expect(consoleError).not.toHaveBeenCalled();
    expect(model.state.checkingSyntax).toBeFalsy();
    consoleError.mockRestore();
  });

  it('does not surface expected render cancellations as user-facing errors', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockRender.mockReturnValueOnce(vi.fn().mockRejectedValue(new Error('Cancelled')));

    await model.render({ isPreview: true, now: true });

    expect(consoleError).not.toHaveBeenCalled();
    expect(model.state.error).toBeUndefined();
    expect(model.state.previewing).toBeFalsy();
    consoleError.mockRestore();
  });

  it('normalizes render timeout errors into user-facing text', async () => {
    mockRender.mockReturnValueOnce(
      vi.fn().mockRejectedValue(new Error('Compile timed out after 30s')),
    );

    await model.render({ isPreview: true, now: true });

    expect(model.state.error).toBe(
      'Preview timed out. Try simplifying the model or rendering a smaller part.',
    );
    expect(model.state.errorDetails).toBe('Compile timed out after 30s');
  });

  it('preserves syntax markers when a render fails with parser errors', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockRender.mockReturnValueOnce(
      vi.fn().mockRejectedValue(
        createOperationFailure('preview', 'OpenSCAD invocation failed: parser error', {
          logText: 'ERROR: Parser error in file "/home/playground.scad", line 1: syntax error',
          markers: [
            {
              startLineNumber: 1,
              startColumn: 1,
              endLineNumber: 1,
              endColumn: 100,
              message: 'syntax error',
              severity: 'error' as const,
            },
          ],
        }),
      ),
    );

    await model.render({ isPreview: true, now: true });

    expect(model.state.error).toBe(
      'OpenSCAD reported syntax errors. Review the highlighted lines and logs.',
    );
    expect(model.state.lastCheckerRun?.markers).toHaveLength(1);
    expect(model.state.lastCheckerRun?.logText).toContain('Parser error');
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('surfaces external source load failures through state.error', async () => {
    model = new Model(
      mockFs as unknown as FS,
      {
        ...createTestState(undefined),
        params: {
          activePath: defaultSourcePath,
          sources: [
            { kind: 'remote', path: defaultSourcePath, url: 'https://example.com/model.scad' },
          ],
          features: [],
          exportFormat2D: 'svg',
          exportFormat3D: 'stl',
        },
      },
      (s) => stateHistory.push(s),
      undefined,
    );

    model.init();
    await nextTicks();

    expect(model.state.error).toBe('External source URLs must stay on this site.');
    expect(model.state.errorDetails).toBe('source URL must be same-origin relative/absolute.');
    expect(mockRender).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// describe: stale-result rejection by source revision (#56)
// ---------------------------------------------------------------------------

describe('Model — stale-result rejection (#56)', () => {
  const glb = () => new File(['x'], 'test.glb', { type: 'model/gltf-binary' });

  it('drops a render result carrying a superseded source revision', async () => {
    mockRender.mockReturnValueOnce(
      // 99999 can never match the live counter (it starts at 0 and only this
      // test's single render runs), so the result is stale and must be dropped.
      vi.fn().mockResolvedValue({
        outFile: glb(),
        logText: '',
        markers: [],
        elapsedMillis: 0,
        revision: 99999,
      }),
    );

    await model.render({ isPreview: false, now: true });
    await nextTicks();

    expect(model.state.output).toBeUndefined();
    // The dropped result must still release the spinner it owns, or the UI
    // (Render/Export buttons, viewer overlay) stays stuck unrecoverably.
    expect(model.state.rendering).toBeFalsy();
  });

  it('applies a render result whose revision matches the current revision', async () => {
    // No source change since construction, so the live revision is still 0.
    mockRender.mockReturnValueOnce(
      vi.fn().mockResolvedValue({
        outFile: glb(),
        logText: '',
        markers: [],
        elapsedMillis: 0,
        revision: 0,
      }),
    );

    await model.render({ isPreview: false, now: true });
    await nextTicks();

    expect(model.state.output).toBeDefined();
  });

  it('applies a render result with no revision (pre-revision worker)', async () => {
    // The default mock omits `revision`; an absent revision is treated as fresh.
    await model.render({ isPreview: false, now: true });
    await nextTicks();

    expect(model.state.output).toBeDefined();
  });

  it('clears the spinner when an in-flight render is invalidated by newFile()', async () => {
    // Reproduces the real trigger: a render is in flight when the user creates a
    // new file, which bumps the source revision without dispatching a new render.
    let resolveRender!: (v: unknown) => void;
    mockRender.mockReturnValueOnce(
      vi.fn().mockReturnValue(
        new Promise((r) => {
          resolveRender = r;
        }),
      ),
    );

    const renderPromise = model.render({ isPreview: false, now: true });
    await nextTicks(1);
    expect(model.state.rendering).toBe(true);

    model.newFile(); // bumps the revision; does not dispatch a render

    // The in-flight render now lands, stamped with the pre-newFile revision (0).
    resolveRender({ outFile: glb(), logText: '', markers: [], elapsedMillis: 0, revision: 0 });
    await renderPromise;
    await nextTicks();

    expect(model.state.output).toBeUndefined();
    expect(model.state.rendering).toBeFalsy();
  });

  it('drops a stale syntax result instead of applying its checker run', async () => {
    mockCheckSyntax.mockReturnValueOnce(
      vi.fn().mockResolvedValue({
        logText: 'STALE',
        markers: [],
        parameterSet: undefined,
        revision: 99999,
      }),
    );

    await model.checkSyntax();
    await nextTicks();

    expect(model.state.lastCheckerRun).toBeUndefined();
    expect(model.state.checkingSyntax).toBeFalsy();
  });
});

// ---------------------------------------------------------------------------
// describe: multi-file project contract (#123)
// ---------------------------------------------------------------------------

describe('Model — multi-file project contract (#123)', () => {
  it('setProject replaces sources + entry and recompiles', async () => {
    model.setProject(
      [
        { path: 'a.scad', content: 'cube(1);' },
        { path: 'main.scad', content: 'use <a.scad>\nsphere(1);' },
      ],
      'main.scad',
    );
    await nextTicks();

    expect(model.state.params.sources.map((s) => s.path)).toEqual([
      '/home/a.scad',
      '/home/main.scad',
    ]);
    expect(model.state.params.activePath).toBe('/home/main.scad');
    expect(mockRender).toHaveBeenCalled(); // processSource drove a preview
  });

  it('setProject surfaces an error for an unsafe path (no throw out of the method)', () => {
    model.setProject([{ path: '../escape.scad', content: 'x' }]);
    expect(model.state.error).toBeTruthy();
  });

  it('updateFile replaces a non-active file and recompiles the entry', async () => {
    model.setProject(
      [
        { path: 'main.scad', content: 'use <a.scad>' },
        { path: 'a.scad', content: 'cube(1);' },
      ],
      'main.scad',
    );
    await nextTicks();
    vi.clearAllMocks();

    model.updateFile('a.scad', 'cube(2);');
    await nextTicks();

    const a = model.state.params.sources.find((s) => s.path === '/home/a.scad');
    expect(a && 'content' in a ? a.content : undefined).toBe('cube(2);');
    expect(model.state.params.activePath).toBe('/home/main.scad'); // unchanged
    expect(mockRender).toHaveBeenCalled(); // entry recompiled (it `use`s a.scad)
  });

  it('setEntryPoint switches the active file and recompiles', async () => {
    model.setProject([
      { path: 'a.scad', content: 'cube(1);' },
      { path: 'b.scad', content: 'sphere(1);' },
    ]);
    await nextTicks();
    vi.clearAllMocks();

    model.setEntryPoint('b.scad');
    await nextTicks();

    expect(model.state.params.activePath).toBe('/home/b.scad');
    expect(mockRender).toHaveBeenCalled();
  });

  it('setEntryPoint is a no-op for an unknown file', () => {
    model.setProject([{ path: 'a.scad', content: 'A' }]);
    const before = model.state.params.activePath;
    model.setEntryPoint('ghost.scad');
    expect(model.state.params.activePath).toBe(before);
  });

  it('setEntryPoint is a no-op (no recompile) when the file is already active', async () => {
    model.setProject([{ path: 'a.scad', content: 'A' }], 'a.scad');
    await nextTicks();
    vi.clearAllMocks();
    model.setEntryPoint('a.scad'); // already active
    await nextTicks();
    expect(mockRender).not.toHaveBeenCalled();
  });

  it("dispatches an 'operation' event carrying the terminal result", async () => {
    const seen: { status: string }[] = [];
    model.addEventListener('operation', (e) => seen.push((e as CustomEvent).detail));
    model.setVar('x', 1); // triggers a preview render
    await nextTicks();
    expect(seen.length).toBeGreaterThanOrEqual(1);
    expect(seen.every((r) => ['success', 'error', 'cancelled'].includes(r.status))).toBe(true);
  });

  it('cancel() is safe to call when nothing is in flight', () => {
    expect(() => model.cancel()).not.toThrow();
  });

  it('removeFile of the active entry re-points deterministically and recompiles', async () => {
    model.setProject(
      [
        { path: 'a.scad', content: 'cube(1);' },
        { path: 'main.scad', content: 'sphere(1);' },
      ],
      'a.scad',
    );
    await nextTicks();
    vi.clearAllMocks();

    model.removeFile('a.scad');
    await nextTicks();

    expect(model.state.params.sources.map((s) => s.path)).toEqual(['/home/main.scad']);
    expect(model.state.params.activePath).toBe('/home/main.scad');
    expect(mockRender).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// describe: every load resets the same results (#360)
// ---------------------------------------------------------------------------

describe('Model — load resets (#360)', () => {
  const RESULT_FIELDS = [
    'lastCheckerRun',
    'output',
    'export',
    'preview',
    'currentRunLogs',
    'error',
    'errorDetails',
    'is2D',
  ] as const;

  // The compile a load starts may re-initialize a field (render sets
  // currentRunLogs to []), so the check is that no stale value survives.
  const staleValue = (field: string) => (field === 'is2D' ? true : { stale: field });

  function withStaleResults() {
    model.setProject(
      [
        { path: 'a.scad', content: 'cube(1);' },
        { path: 'b.scad', content: 'sphere(1);' },
      ],
      'a.scad',
    );
    model.mutate((s) => {
      const stale = s as unknown as Record<string, unknown>;
      for (const field of RESULT_FIELDS) stale[field] = staleValue(field);
    });
  }

  const loads: [string, () => void][] = [
    ['setProject', () => model.setProject([{ path: 'c.scad', content: 'cube(2);' }], 'c.scad')],
    ['setEntryPoint', () => model.setEntryPoint('b.scad')],
    ['openFile', () => model.openFile('/home/b.scad')],
    ['newFile', () => model.newFile()],
    ['removeFile (entry)', () => model.removeFile('a.scad')],
    ['loadSource', () => model.loadSource('cylinder(1);')],
  ];

  it.each(loads)('%s clears every result field', (_name, load) => {
    withStaleResults();
    load();
    const state = model.state as unknown as Record<string, unknown>;
    for (const field of RESULT_FIELDS) expect(state[field], field).not.toEqual(staleValue(field));
  });
});
