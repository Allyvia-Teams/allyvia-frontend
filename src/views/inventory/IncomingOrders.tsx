// views/inventory/IncomingOrders.tsx
//
// Orders that are on their way, with a Receive button: the "box arrived" step of
// the Vendors tab. It reuses the purchase-order receive form (prefilled with what
// is still outstanding, quantities editable for a short shipment, one
// idempotency key per opening), so there is one receive path in the app and stock
// still moves only through the existing receive endpoint.
//
// Hidden when nothing is on its way.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';

import MainCard from 'ui-component/cards/MainCard';

import { getItemDetails } from 'api/inventory.api';
import type { PurchaseOrder, PurchaseOrderReceiveResult } from 'api/inventoryPurchasing.api';
import { listIncomingOrders } from 'api/vendorImport.api';
import { useSelector } from 'store';

import { ReceiveDialog } from './PurchaseOrderEditor';
import ReceivingLabelsDialog, { type ReceivingLabelItem } from './ReceivingLabelsDialog';
import { describeLineProgress, describePurchasingError, poActionsFor, receiptProgress } from './purchasing';
import { receivedLabelLines } from './vendorImport';

interface Props {
  /** Bump to reload, for example after a file import creates new orders. */
  refreshKey?: number;
  /** Called after stock moved, so the page can refresh counts elsewhere. */
  onReceived?: (result: PurchaseOrderReceiveResult) => void;
}

const describeOrderSize = (order: PurchaseOrder): string => {
  const items = order.lines.length;
  const units = receiptProgress(order.lines).ordered;
  return `${items} ${items === 1 ? 'item' : 'items'} · ${units} ${units === 1 ? 'unit' : 'units'}`;
};

export default function IncomingOrders({ refreshKey = 0, onReceived }: Props) {
  const { currentRole } = useSelector((state) => state.auth);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [receiving, setReceiving] = useState<PurchaseOrder | null>(null);
  const [labels, setLabels] = useState<ReceivingLabelItem[]>([]);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<PurchaseOrderReceiveResult | null>(null);
  const [preparingLabels, setPreparingLabels] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listIncomingOrders();
      // The server already filters to open orders. Keeping only those that can
      // still be received is a belt and braces guard, not a second definition.
      setOrders(rows.filter((order) => poActionsFor(order.status).receive));
      setError(null);
    } catch (err) {
      setError(describePurchasingError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const handleReceived = (result: PurchaseOrderReceiveResult) => {
    const units = result.received_now.reduce((total, move) => total + move.delta, 0);
    setNotice(`${units} ${units === 1 ? 'unit' : 'units'} received against ${result.po_number}.`);
    setLastReceipt(result);
    // The receive response is the whole order. Replace the row, and drop it once
    // everything has arrived.
    setOrders((current) =>
      current.flatMap((order) => {
        if (order.id !== result.id) return [order];
        return poActionsFor(result.status).receive ? [result] : [];
      })
    );
    onReceived?.(result);
  };

  const printLabels = async () => {
    if (!lastReceipt) return;
    setPreparingLabels(true);
    try {
      const lines = receivedLabelLines(lastReceipt);
      const items = await Promise.all(
        lines.map(async (line): Promise<ReceivingLabelItem> => {
          // A PO line carries no barcode, so read it from the item itself.
          let barcode = '';
          try {
            const item = await getItemDetails(String(line.itemId), currentRole?.company_id ?? '');
            barcode = item?.barcode ?? '';
          } catch {
            // The label dialog tells her which items have no barcode and skips them.
          }
          return { id: line.itemId, name: line.name, sku: line.sku, barcode, quantity: line.quantity };
        })
      );
      setLabels(items);
      setLabelsOpen(true);
    } finally {
      setPreparingLabels(false);
    }
  };

  const hasLabels = useMemo(() => (lastReceipt ? receivedLabelLines(lastReceipt).length > 0 : false), [lastReceipt]);

  if (!loading && orders.length === 0 && !error && !notice) return null;

  return (
    <MainCard title="Incoming orders" secondary={loading ? <CircularProgress size={18} /> : undefined}>
      <Stack spacing={1.5}>
        {error && (
          <Alert severity="error" onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {notice && (
          <Alert
            severity="success"
            onClose={() => {
              setNotice(null);
              setLastReceipt(null);
            }}
            action={
              hasLabels ? (
                <Button color="inherit" size="small" onClick={printLabels} disabled={preparingLabels}>
                  {preparingLabels ? 'Preparing…' : 'Print labels'}
                </Button>
              ) : undefined
            }
          >
            {notice}
          </Alert>
        )}

        {orders.map((order) => {
          const progress = receiptProgress(order.lines);
          return (
            <Stack
              key={order.id}
              direction="row"
              spacing={2}
              alignItems="center"
              sx={{ py: 0.5, borderBottom: 1, borderColor: 'divider', '&:last-of-type': { borderBottom: 0 } }}
            >
              <Box sx={{ minWidth: 160 }}>
                <Typography variant="body2">{order.supplier_name}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {order.po_number}
                </Typography>
              </Box>
              <Typography variant="body2" sx={{ minWidth: 150 }}>
                {describeOrderSize(order)}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ flexGrow: 1 }}>
                {describeLineProgress({ qty_ordered: progress.ordered, qty_received: progress.received })}
              </Typography>
              <Button size="small" variant="outlined" onClick={() => setReceiving(order)}>
                {progress.anyReceived ? 'Receive rest' : 'Receive'}
              </Button>
            </Stack>
          );
        })}
      </Stack>

      {receiving && (
        <ReceiveDialog
          open
          order={receiving}
          onClose={() => setReceiving(null)}
          onReceived={handleReceived}
          onStale={(message) => {
            setError(message);
            load();
          }}
        />
      )}

      <ReceivingLabelsDialog open={labelsOpen} onClose={() => setLabelsOpen(false)} items={labels} />
    </MainCard>
  );
}
