import { describe, it, expect, vi } from 'vitest';

const bundled = vi.hoisted(() => ({ editor: 'bundled-monaco' }));
const loaderConfig = vi.hoisted(() => vi.fn());

vi.mock('monaco-editor', () => bundled);
vi.mock('@monaco-editor/react', () => ({ loader: { config: loaderConfig } }));
// jsdom has no workers.
vi.mock('monaco-editor/esm/vs/editor/editor.worker?worker', () => ({ default: class { kind = 'editor'; } }));
vi.mock('monaco-editor/esm/vs/language/json/json.worker?worker', () => ({ default: class { kind = 'json'; } }));
vi.mock('monaco-editor/esm/vs/language/css/css.worker?worker', () => ({ default: class { kind = 'css'; } }));
vi.mock('monaco-editor/esm/vs/language/html/html.worker?worker', () => ({ default: class { kind = 'html'; } }));
vi.mock('monaco-editor/esm/vs/language/typescript/ts.worker?worker', () => ({ default: class { kind = 'ts'; } }));

describe('monaco', () => {
  it('loads the code editor and its workers from the app itself', async () => {
    await import('../monaco');
    expect(loaderConfig).toHaveBeenCalledTimes(1);
    const arg = loaderConfig.mock.calls[0][0];
    expect(arg.monaco.editor).toBe('bundled-monaco');
    expect(arg.paths).toBeUndefined();
    expect(window.MonacoEnvironment!.getWorker!('', 'json')).toMatchObject({ kind: 'json' });
    expect(window.MonacoEnvironment!.getWorker!('', 'typescript')).toMatchObject({ kind: 'ts' });
    expect(window.MonacoEnvironment!.getWorker!('', 'plaintext')).toMatchObject({ kind: 'editor' });
  });
});
