import { useMemo, type ReactNode } from 'react';
import { Space, Spin, Typography } from 'antd';
import { Link, useLocation } from 'react-router-dom';
import { modelName, MODELS, placeOf } from '../addresses';
import { useModelKnown } from '../api/queries';
import type { ModelRef } from '../api/workflows/workflowDocTypes';

function NoModel({ text }: { text: string }) {
  return (
    <Space>
      <Typography.Text>{text}</Typography.Text>
      <Link to={MODELS}>All models</Link>
    </Space>
  );
}

function OfModel({ modelRef, children }: { modelRef: ModelRef; children: (modelRef: ModelRef) => ReactNode }) {
  const known = useModelKnown(modelRef);
  if (known === 'loading') return <Spin />;
  if (known === 'missing') return <NoModel text={`This environment has no model ${modelName(modelRef)}.`} />;
  return <>{children(modelRef)}</>;
}

/** A screen of the model the address names, made anew for each model; or the word that there is no such model. */
export function ModelScreen({ children }: { children: (modelRef: ModelRef) => ReactNode }) {
  const { model } = placeOf(useLocation().pathname);
  const key = model && JSON.stringify(model);
  // The same object while the address names the same model.
  const modelRef = useMemo(() => (key === undefined ? undefined : (JSON.parse(key) as ModelRef)), [key]);
  if (modelRef === undefined) return <NoModel text="This address names no model." />;
  return <OfModel key={key} modelRef={modelRef}>{children}</OfModel>;
}
