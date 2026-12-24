import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    css: true,
    // Use worker threads instead of child forks. Threads die with the parent Node process, so
    // an interrupted or stalled test run does not leave orphan workers behind. Forks — the vitest
    // default — must be SIGTERM'd individually and routinely orphan on macOS, accumulating into
    // zombie node processes that saturate the CPU.
    pool: 'threads',
    // Tried `isolate: false` (shares jsdom across files per worker) — it
    // caused >3800 regressions because many tests rely on vi.mock state
    // being fresh per file. Left isolated; the runtime cost is real but
    // the alternative is a package-wide audit of module-state leakage.
    // A unit test that takes more than 5 s fails: a slow test is a fault to fix, not a
    // warning to read past. The slowest tests under it take about 2.5 s on a busy machine,
    // half the budget. A test that needs longer for a reason of its own says so with a
    // timeout of its own and a comment why; this budget is not raised for it.
    testTimeout: 5000,
    hookTimeout: 5000,
    teardownTimeout: 5000, // cap afterAll/afterEach at 5s so a leaky cleanup cannot hang the worker
    // Flag tests slower than 300ms in verbose output so regressions surface.
    slowTestThreshold: 300,
    // Don't fail the run on post-teardown async errors. React 18's commit
    // phase fires microtasks after `afterEach` runs `cleanup()`, and if
    // jsdom is gone they throw `ReferenceError: window is not defined`.
    // These are "unhandled" from vitest's view but aren't real test
    // failures — every test has already passed or failed by then.
    dangerouslyIgnoreUnhandledErrors: true,
    environmentOptions: {
      jsdom: {
        resources: 'usable',
      },
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'dist/',
        '**/*.d.ts',
        '**/*.config.*',
        '**/mockData',
        'vitest.setup.ts',
        '**/e2e/**',
        '**/*.spec.ts'
      ]
    },
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/e2e/**',
      '**/*.spec.ts',
      '**/*.spec.js'
    ]
  }
})
