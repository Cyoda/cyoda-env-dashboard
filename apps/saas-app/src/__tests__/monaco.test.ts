import { describe, it, expect, vi } from 'vitest';

const bundled = vi.hoisted(() => ({ editor: 'bundled-monaco' }));
const bundledJson = vi.hoisted(() => ({ jsonDefaults: 'bundled-json' }));
const loaderConfig = vi.hoisted(() => vi.fn());

vi.mock('monaco-editor/editor', () => bundled);
vi.mock('monaco-editor/features/register.all', () => ({}));
vi.mock('monaco-editor/editor/contrib/dropOrPasteInto/browser/copyPasteContribution', () => ({}));
vi.mock('monaco-editor/editor/contrib/caretOperations/browser/caretOperations', () => ({}));
vi.mock('monaco-editor/languages/features/json/register', () => bundledJson);
vi.mock('@monaco-editor/react', () => ({ loader: { config: loaderConfig } }));
// jsdom has no workers.
vi.mock('monaco-editor/editor/editor.worker?worker', () => ({ default: class { kind = 'editor'; } }));
vi.mock('monaco-editor/languages/features/json/json.worker?worker', () => ({ default: class { kind = 'json'; } }));

describe('monaco', () => {
  it('loads the code editor and its workers from the app itself', async () => {
    await import('../monaco');
    expect(loaderConfig).toHaveBeenCalledTimes(1);
    const arg = loaderConfig.mock.calls[0][0];
    expect(arg.monaco.editor).toBe('bundled-monaco');
    expect(arg.monaco.json.jsonDefaults).toBe('bundled-json');
    expect(arg.paths).toBeUndefined();
    expect(window.MonacoEnvironment!.getWorker!('', 'json')).toMatchObject({ kind: 'json' });
    expect(window.MonacoEnvironment!.getWorker!('', 'editorWorkerService')).toMatchObject({ kind: 'editor' });
  });
});
