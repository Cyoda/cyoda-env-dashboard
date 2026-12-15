import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { App } from 'antd';
import { ConfigView } from '../../views/ConfigView';
import type { WorkflowDoc } from '../../../../gateways';

const doc: WorkflowDoc = {
  version: '1.0', name: 'wf', initialState: 'draft',
  states: { draft: { transitions: [] } }, active: true,
};

describe('ConfigView', () => {
  it('renders pretty-printed JSON of the doc', () => {
    const { container } = render(
      <App>
        <ConfigView doc={doc} />
      </App>
    );
    // The <pre> contains the full JSON; assert text fragments.
    expect(container.textContent).toContain('"version": "1.0"');
    expect(container.textContent).toContain('"initialState": "draft"');
  });
});
