// @vitest-environment jsdom
// #361: the embed shell boots through init() whether or not a model URL is
// present; with one, the session starts with no project, so init() is a no-op.

vi.mock('./osc-viewer-panel.ts', () => ({}));
vi.mock('./osc-customizer-panel.ts', () => ({}));
// The model fetch never settles: these tests only observe boot, not the load.
vi.mock('../../state/url-mode.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../state/url-mode.ts')>()),
  fetchExternalModel: vi.fn(() => new Promise(() => {})),
  fetchPublishedProject: vi.fn(() => new Promise(() => {})),
}));

import type { State } from '../../state/app-state.ts';
import type { OpenScadSession } from '../../state/session.ts';
import type { UrlModeParams } from '../../state/url-mode.ts';
import './osc-embed-shell.ts';

async function mountShell(modelUrl: string | null) {
  const model = Object.assign(new EventTarget(), {
    state: { params: { vars: {} } } as unknown as State,
    init: vi.fn(),
    mutate: vi.fn(),
  });
  const el = document.createElement('osc-embed-shell') as HTMLElement & {
    session: OpenScadSession;
    urlParams: UrlModeParams;
    updateComplete: Promise<boolean>;
  };
  el.session = { model } as unknown as OpenScadSession;
  el.urlParams = {
    mode: 'embed',
    modelUrl,
    parentOrigin: null,
    prePopulatedVars: {},
    embedControls: false,
    embedDownload: false,
    viewOverrides: {},
  } satisfies UrlModeParams;
  document.body.appendChild(el);
  await el.updateComplete;
  return { model };
}

describe('osc-embed-shell boot (#361)', () => {
  afterEach(() => document.body.replaceChildren());

  it('calls init() without a model URL', async () => {
    const { model } = await mountShell(null);
    expect(model.init).toHaveBeenCalledTimes(1);
  });

  it('calls init() with a model URL too; the empty project makes it a no-op', async () => {
    const { model } = await mountShell('https://example.test/m.scad');
    expect(model.init).toHaveBeenCalledTimes(1);
  });
});
