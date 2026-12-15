/**
 * A workflow as people keep them on a running cyoda-go: numbers that a
 * JavaScript number would change, every kind of criterion, a processor with
 * all its settings and attachEntity false (which the export leaves out),
 * schedules and annotations.
 */
const orders = {
  version: '1.5',
  name: 'orders',
  desc: 'Orders of a running system',
  initialState: 'open',
  active: true,
  annotations: { limit: 'LIMIT_ONE', big: 'BIG' },
  states: {
    open: {
      annotations: { ui: { x: 10 } },
      transitions: [
        {
          name: 'approve',
          next: 'done',
          manual: true,
          criterion: {
            type: 'group',
            operator: 'AND',
            conditions: [
              { type: 'simple', jsonPath: '$.amount', operatorType: 'GREATER_THAN', value: 'AMOUNT' },
              { type: 'simple', jsonPath: '$.id', operator: 'BETWEEN', value: ['BIG', 'BIG'] },
              { type: 'array', jsonPath: '$.tags[*]', operation: 'EQUALS', values: ['a', null] },
              { type: 'lifecycle', field: 'state', operatorType: 'EQUALS', value: 'open' },
              {
                type: 'group',
                operator: 'NOT',
                conditions: [{
                  type: 'function',
                  function: {
                    name: 'blocked',
                    config: { calculationNodesTags: 'checks', retryPolicy: 'NONE' },
                    criterion: { type: 'simple', jsonPath: '$.vip', operatorType: 'EQUALS', value: true },
                  },
                }],
              },
            ],
          },
          criterionAnnotations: { displayName: 'Big enough' },
          processors: [{
            type: 'externalized',
            name: 'notify',
            executionMode: 'COMMIT_BEFORE_DISPATCH',
            startNewTxOnDispatch: true,
            annotations: { displayName: 'Notify' },
            config: { attachEntity: false, calculationNodesTags: 'mail', responseTimeoutMs: 30000, retryPolicy: 'FIXED', context: 'ctx' },
          }],
        },
        { name: 'expire', next: 'done', manual: false, schedule: { delayMs: 86400000, timeoutMs: 600000 } },
      ],
    },
    done: {},
  },
};

// JSON.stringify cannot write 1.0, 10.50 or a number beyond 2^53, so they go in as text.
export const ordersText = JSON.stringify(orders)
  .replace('"LIMIT_ONE"', '1.0')
  .replaceAll('"BIG"', '12345678901234567890')
  .replace('"AMOUNT"', '10.50');
