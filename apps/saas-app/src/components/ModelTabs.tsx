import { Link } from 'react-router-dom';
import { tabAddress, type Place, type Tab } from '../addresses';

const TABS: [Tab, string][] = [
  ['schema', 'Schema'],
  ['workflows', 'Workflows'],
  ['entities', 'Entities'],
];

/** The views of the model shown, as links. */
export function ModelTabs({ place: { model, tab } }: { place: Place }) {
  if (!model) return null;
  return (
    <nav aria-label="Views of the model" className="model-tabs">
      {TABS.map(([key, name]) => (
        <Link key={key} to={tabAddress(model, key)} aria-current={key === tab ? 'page' : undefined}>
          {name}
        </Link>
      ))}
    </nav>
  );
}
