/** The start page: the models of the environment, with the ways into each. */
import { useMemo, useState, type CSSProperties } from 'react';
import { Alert, Button, Input, Space, Spin, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { Link } from 'react-router-dom';
import { modelName, tabAddress } from '../../addresses';
import { countKey } from '../../api/entityStats';
import { useEntityCounts, useEntityModelList } from '../../api/queries';
import type { ModelRef } from '../../api/workflows';
import { modelGroups } from '../../components/modelGroups';
import { PageHeading } from '../../components/PageHeading';

const { Text } = Typography;

/** In a narrow window a long name breaks, so that the ways into the model stay in view. */
const LONG_NAME: CSSProperties = { display: 'inline-block', minWidth: 90, overflowWrap: 'anywhere' };

/** One version of a model. `span` is the number of rows its name covers; 0 when a row above has it. */
interface VersionRow {
  ref: ModelRef;
  span: number;
}

export function Models() {
  const models = useEntityModelList({ afresh: true });
  const counts = useEntityCounts();
  const [filter, setFilter] = useState('');
  const rows = useMemo<VersionRow[]>(
    () =>
      modelGroups(models.data ?? [], filter).flatMap(({ name, versions }) =>
        versions.map((version, i) => ({ ref: { entityName: name, modelVersion: version }, span: i === 0 ? versions.length : 0 })),
      ),
    [models.data, filter],
  );

  const columns: ColumnsType<VersionRow> = [
    { title: 'Model', key: 'name', onCell: ({ span }) => ({ rowSpan: span }), render: (_, { ref }) => <Text strong style={LONG_NAME}>{ref.entityName}</Text> },
    { title: 'Version', key: 'version', render: (_, { ref }) => ref.modelVersion },
    ...(counts.isError
      ? []
      : [
          {
            title: 'Entities',
            key: 'entities',
            align: 'right' as const,
            render: (_: unknown, { ref }: VersionRow) => counts.data && (counts.data.get(countKey(ref)) ?? 0).toLocaleString('en-GB'),
          },
        ]),
    {
      title: 'Go to',
      key: 'views',
      render: (_, { ref }) => (
        <Space size={[16, 4]} wrap>
          <Link to={tabAddress(ref, 'schema')} aria-label={`Schema of ${modelName(ref)}`}>Schema</Link>
          <Link to={tabAddress(ref, 'workflows')} aria-label={`Workflows of ${modelName(ref)}`}>Workflows</Link>
          <Link to={tabAddress(ref, 'entities')} aria-label={`Entities of ${modelName(ref)}`}>Entities</Link>
        </Space>
      ),
    },
  ];

  let body: React.ReactNode;
  if (models.data === undefined) {
    body = models.isError ? (
      <Alert type="error" message="The models could not be loaded." action={<Button size="small" onClick={() => void models.refetch()}>Try again</Button>} />
    ) : (
      <Spin />
    );
  } else if (models.data.length === 0) {
    body = <Text>This environment has no models.</Text>;
  } else {
    body = (
      <>
        <Input
          aria-label="Filter models"
          placeholder="Filter models"
          allowClear
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          style={{ width: 320, maxWidth: '100%' }}
        />
        {counts.isError && (
          <Alert
            type="warning"
            message="The number of entities could not be loaded."
            action={<Button size="small" onClick={() => void counts.refetch()}>Try again</Button>}
          />
        )}
        {rows.length === 0 ? (
          <Text>No model has that name.</Text>
        ) : (
          <Table
            rowKey={({ ref }) => countKey(ref)}
            columns={columns}
            dataSource={rows}
            pagination={false}
            size="small"
          />
        )}
      </>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeading title="Models">Models</PageHeading>
      {body}
    </div>
  );
}
