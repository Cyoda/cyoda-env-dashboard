import React from 'react';
import { Modal, Spin } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { getInstancesGateway } from '../../api/instances';
import { JsonEditor } from './JsonEditor';

export interface EntityAtTransactionModalProps {
  open: boolean;
  onClose: () => void;
  entityId: string;
  transactionId: string;
}

export const EntityAtTransactionModal: React.FC<EntityAtTransactionModalProps> = ({ open, onClose, entityId, transactionId }) => {
  const query = useQuery({
    queryKey: ['instances', 'load-at', entityId, transactionId],
    queryFn: () => getInstancesGateway().load(entityId, { transactionId }),
    enabled: open,
  });
  return (
    <Modal open={open} onCancel={onClose} footer={null} width={900} title={`Entity at Transaction: ${transactionId}`} destroyOnHidden>
      {query.isLoading ? <Spin /> : (
        <JsonEditor value={query.data?.data} height="60vh" resetKey={transactionId} />
      )}
    </Modal>
  );
};
