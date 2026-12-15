import { describe, it, expect, vi } from 'vitest';

const bundled = vi.hoisted(() => ({ editor: 'bundled-monaco' }));
const loaderConfig = vi.hoisted(() => vi.fn());
const setupWorkers = vi.hoisted(() => vi.fn());

vi.mock('monaco-editor', () => bundled);
vi.mock('@monaco-editor/react', () => ({ loader: { config: loaderConfig } }));
vi.mock('@cyoda/ui-lib-react/components/CodeEditor/monacoWorkers', () => ({
  setupMonacoWorkers: setupWorkers,
}));

describe('monaco', () => {
  it('loads the code editor from the app itself', async () => {
    await import('../monaco');
    expect(loaderConfig).toHaveBeenCalledTimes(1);
    const arg = loaderConfig.mock.calls[0][0];
    expect(arg.monaco.editor).toBe('bundled-monaco');
    expect(arg.paths).toBeUndefined();
    expect(setupWorkers).toHaveBeenCalledTimes(1);
  });
});
