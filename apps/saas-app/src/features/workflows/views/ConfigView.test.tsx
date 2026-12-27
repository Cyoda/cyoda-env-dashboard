import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ConfigView } from './ConfigView';

describe('ConfigView', () => {
  it('shows the text as it is given', () => {
    const json = '{\n  "name": "Prize",\n  "limit": 1.0\n}';
    render(<ConfigView json={json} />);
    expect(screen.getByTestId('workflow-json').textContent).toBe(json);
  });
});
