/** The line above the diagram: what its numbers are, and the way to the entities of the chosen state. */
import React from 'react';
import { Button, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { writeFindRequest } from '../../api/instances/findRequest';
import type { ModelRef } from '../../api/workflows';
import { findRequestOf } from '../entity/lib/conditions';
import { countIn, entitiesText } from '../graph/overlays';
import type { StateCountsQuery } from './useStateCounts';

const { Text } = Typography;

export interface StateCountProps {
  modelRef: ModelRef;
  /** The state chosen in the diagram. */
  state: string | undefined;
  counts: StateCountsQuery;
}

export const StateCount: React.FC<StateCountProps> = ({ modelRef, state, counts }) => {
  const model = `${modelRef.entityName}.${modelRef.modelVersion}`;
  const instances = `/instances?${new URLSearchParams({ entityName: modelRef.entityName, modelVersion: String(modelRef.modelVersion) })}`;
  const count = counts.data && state !== undefined ? countIn(counts.data, state) : undefined;
  return (
    <div role="status" style={{ minHeight: 24 }}>
      {counts.isError ? (
        <Text type="secondary">
          The entities in each state could not be counted.{' '}
          <Button size="small" onClick={() => void counts.refetch()}>Try again</Button>
        </Text>
      ) : state === undefined ? (
        <Text type="secondary">{`The numbers are all entities of ${model} in each state, whichever workflow they are in.`}</Text>
      ) : (
        <>
          <Text strong>{state}</Text>{' '}
          {count !== undefined && <Text>{`${entitiesText(count)}. `}</Text>}
        </>
      )}
      {state !== undefined && count !== 0 && (
        <Link to={instances} state={writeFindRequest(findRequestOf(modelRef, [], state))}>{`Show the entities in ${state}`}</Link>
      )}
    </div>
  );
};
