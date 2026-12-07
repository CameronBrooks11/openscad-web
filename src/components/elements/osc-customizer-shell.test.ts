// @vitest-environment jsdom
// A published customizer surface honors the boot config's `download` flag, as
// the embed surface does: the template sets `download: true` on every live
// customizer, and without the button a customized model could not be saved.

vi.mock('./osc-viewer-panel.ts', () => ({}));
vi.mock('./osc-customizer-panel.ts', () => ({}));

import type { State } from '../../state/app-state.ts';
import type { OpenScadSession } from '../../state/session.ts';
import type { UrlModeParams } from '../../state/url-mode.ts';
import './osc-customizer-shell.ts';
import type { OscCustomizerShell } from './osc-customizer-shell.ts';

function makeSession(state: Partial<State>) {
  const model = Object.assign(new EventTarget(), {
    state: state as State,
    init: vi.fn(),
    mutate: vi.fn(),
    export: vi.fn(),
  });
  return { session: { model } as unknown as OpenScadSession, model };
}

async function mountShell(download: boolean, state: Partial<State>) {
  const { session, model } = makeSession(state);
  const el = document.createElement('osc-customizer-shell') as OscCustomizerShell;
  el.session = session;
  el.urlParams = {
    mode: 'customizer',
    modelUrl: null,
    parentOrigin: null,
    prePopulatedVars: {},
    embedControls: false,
    embedDownload: download,
    viewOverrides: {},
  } satisfies UrlModeParams;
  document.body.appendChild(el);
  await el.updateComplete;
  return { el, model };
}

const rendered = {
  is2D: false,
  params: { exportFormat3D: 'stl', exportFormat2D: 'svg' },
  output: { isPreview: true },
} as unknown as Partial<State>;

const downloadButton = (el: OscCustomizerShell) =>
  el.shadowRoot?.querySelector<HTMLButtonElement>('[data-testid=download]') ?? null;

describe('osc-customizer-shell download', () => {
  afterEach(() => document.body.replaceChildren());

  it('shows no download button unless the surface asks for one', async () => {
    const { el } = await mountShell(false, rendered);
    expect(downloadButton(el)).toBeNull();
  });

  it('downloads the customized model in the export format', async () => {
    const { el, model } = await mountShell(true, rendered);
    const button = downloadButton(el);
    expect(button?.textContent?.trim()).toBe('Download STL');
    expect(button?.disabled).toBe(false);
    button!.click();
    expect(model.export).toHaveBeenCalledTimes(1);
  });

  it('waits for a model before it can download', async () => {
    const { el } = await mountShell(true, { ...rendered, output: undefined });
    expect(downloadButton(el)?.disabled).toBe(true);
  });
});
