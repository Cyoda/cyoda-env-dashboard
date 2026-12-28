/**
 * What a model looks like: its fields, and the two forms cyoda-go exports it in.
 *
 * Spec: docs/superpowers/specs/2026-12-26-model-first-design.md §7
 */
import { useSearchParams } from 'react-router-dom';
import { modelName } from '../../addresses';
import type { ModelRef } from '../../api/workflows';
import { ChoiceSwitch, type Choice } from '../../components/ChoiceSwitch';
import { PageHeading } from '../../components/PageHeading';
import { ExportView } from './ExportView';
import { FieldsView } from './FieldsView';
import './schema.css';

type View = 'fields' | 'simple' | 'json';

const VIEWS: Choice<View>[] = [
  { label: 'Fields', value: 'fields' },
  { label: 'Simple Schema', value: 'simple' },
  { label: 'JSON Schema', value: 'json' },
];

export function Schema({ modelRef }: { modelRef: ModelRef }) {
  const [params, setParams] = useSearchParams();
  const asked = params.get('view');
  const view: View = asked === 'simple' || asked === 'json' ? asked : 'fields';
  const choose = (next: View) =>
    setParams((before) => {
      const after = new URLSearchParams(before);
      if (next === 'fields') after.delete('view');
      else after.set('view', next);
      return after;
    });

  return (
    // The JSON fills the window and scrolls inside; the fields scroll with the page.
    <div className={view === 'fields' ? 'schema' : 'schema schema--fill app-page-fill'}>
      <PageHeading title={`${modelName(modelRef)} · Schema`}>Schema</PageHeading>
      <div>
        <ChoiceSwitch label="View" value={view} choices={VIEWS} onChange={choose} />
      </div>
      {view === 'fields' && <FieldsView modelRef={modelRef} />}
      {view === 'simple' && <ExportView key="simple" modelRef={modelRef} format="SIMPLE_VIEW" />}
      {view === 'json' && <ExportView key="json" modelRef={modelRef} format="JSON_SCHEMA" />}
    </div>
  );
}
