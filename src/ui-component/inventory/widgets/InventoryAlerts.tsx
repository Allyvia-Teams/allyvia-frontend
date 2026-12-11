import React from 'react';
import { Typography, Box, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, Tab } from '@mui/material';
import { useSelector } from '../../../store';
import { isOutOfStock, isStockAlertItem, isStockedItem } from 'utils/lowStock';
import { alertBuckets, hasServerStates } from 'views/inventory/recurring';

export const InventoryAlertsPanel: React.FC = () => {
  const items = useSelector((s) => s.inventory.items);
  // One definition, shared with every other surface and with the server
  // (ALL-98). This used to read `(i.reorder_point || 0)`, so an item with no
  // reorder point was compared against zero, and `> 0` hid the empty shelves
  // that most need reordering.
  //
  // Recurring items R6: while the company's switch is on the server sends each item's `stock_state`, and that is the
  // answer (a one-time item at 0 is sold through and belongs on neither list). The rule above is the fallback for a
  // payload without states.
  const serverStates = React.useMemo(() => hasServerStates(items as any[]), [items]);
  const lowStock = React.useMemo(
    () => (serverStates ? alertBuckets(items as any[]).low : items.filter((i: any) => isStockedItem(i) && isStockAlertItem(i))),
    [items, serverStates]
  );
  const outOfStock = React.useMemo(
    () => (serverStates ? alertBuckets(items as any[]).out : items.filter((i: any) => isStockedItem(i) && isOutOfStock(i))),
    [items, serverStates]
  );

  // Toggle via Tabs (0: Low, 1: Out)
  const [tab, setTab] = React.useState(0);
  // (styles for previous buttons removed)

  const rows = (tab === 0 ? lowStock : outOfStock).map((i: any) => ({
    id: i.id,
    name: i.name,
    sku: i.sku || 'N/A',
    quantity: i.quantity_on_hand,
    reorder: i.reorder_point || 0
  }));

  return (
    <Box sx={{ mb: 2 }}>
      <Paper sx={{ width: '100%', overflow: 'hidden' }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" textColor="primary" indicatorColor="primary">
          <Tab label={`Low Stock (${lowStock.length})`} />
          <Tab label={`Out of Stock (${outOfStock.length})`} />
        </Tabs>
        <TableContainer sx={{ maxHeight: 400, overflowX: 'auto' }}>
          <Table stickyHeader size="small" sx={{ minWidth: 300 }}>
            <TableHead>
              <TableRow>
                <TableCell>Item</TableCell>
                {tab === 0 ? (
                  <>
                    <TableCell>Qty</TableCell>
                    <TableCell>ROL</TableCell>
                  </>
                ) : (
                  <TableCell>SKU</TableCell>
                )}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>{r.name}</TableCell>
                  {tab === 0 ? (
                    <>
                      <TableCell>{r.quantity}</TableCell>
                      <TableCell>{r.reorder}</TableCell>
                    </>
                  ) : (
                    <TableCell>{r.sku}</TableCell>
                  )}
                </TableRow>
              ))}
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={tab === 0 ? 3 : 2}>
                    <Typography variant="caption" color="text.secondary">
                      No items
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
    </Box>
  );
};

export default InventoryAlertsPanel;
