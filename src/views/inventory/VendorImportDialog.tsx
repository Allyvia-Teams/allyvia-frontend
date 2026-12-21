// views/inventory/VendorImportDialog.tsx
//
// Drop a vendor file, read the plan, answer anything still unsure, confirm.
//
//   reading  ->  questions (only when the server is unsure)  ->  preview  ->  importing  ->  done
//
// Nothing is written until the one Import button. The server decides what matched
// and what is new; this dialog only shows it, collects answers (each one a PATCH
// that returns a fresh plan) and sends the confirm. Words and button rules live in
// vendorImport.ts; the per-row match cell is VendorImportMatchCell.tsx and a vendor style's
// block is VendorImportStyleBlock.tsx. A confirm uses one idempotency key per opening of the
// dialog, so a double click or a second tab cannot create two sets of orders.
//
// A history file is large (about 4,000 rows, a few hundred styles and orders), so rows,
// style blocks and orders are all paged with "Show more", and the per-order row counts are
// indexed once per plan rather than filtered per order on every render.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography
} from '@mui/material';

import { commitVendorImport, createVendorImport, getVendorImport, updateVendorImport } from 'api/vendorImport.api';
import { listSuppliers, type Supplier } from 'api/inventoryPurchasing.api';
import { listLocations, type Location } from 'api/inventoryStock.api';
import { useSelector } from 'store';
import { newIdempotencyKey } from 'utils/idempotency';

import { formatMoney, sortSuppliersByName, supplierListQuery } from './purchasing';
import VendorImportMatchCell from './VendorImportMatchCell';
import VendorImportStyleBlock from './VendorImportStyleBlock';
import {
  COLUMN_FIELD_OPTIONS,
  MODE_OPTIONS,
  acceptAllLabel,
  bookedAheadReason,
  buildQuestions,
  canImport,
  confidentRows,
  describeCommitResult,
  describeCostsKept,
  describeFreight,
  describeImportError,
  describeNoChange,
  describeOrderDates,
  describeOrderState,
  describePlanSummary,
  describeRowCounts,
  describeVendorQuestion,
  importButtonLabel,
  nothingImportedMessage,
  orderIsWritten,
  orderMode,
  previewEntries,
  rowStatusChip,
  sharedMode,
  sharedModeDefault,
  unmatchedOutcome,
  type Question,
  type VendorCommitResult,
  type VendorImport,
  type VendorImportMode,
  type VendorImportPatch,
  type VendorPlan,
  type VendorPlanRow
} from './vendorImport';

/** `nothing`: the server answered "Nothing was imported" (a second drop with nothing to link). Not a failure. */
type Phase = 'reading' | 'ready' | 'importing' | 'done' | 'nothing' | 'failed';

const PAGE = 100;
const ORDER_PAGE = 50;
/** Plan notes shown before "Show more". A history file can have one per order. */
const WARNING_LIMIT = 4;
/** The preview table's columns, for a style block's full-width row. */
const ROW_COLUMNS = 11;

interface OrderCounts {
  items: number;
  linked: number;
  orderOnly: number;
  created: number;
  problems: number;
}

/** Per-order row counts, in one pass over the rows. */
const countByOrder = (plan: VendorPlan): Map<string, OrderCounts> => {
  const counts = new Map<string, OrderCounts>();
  plan.rows.forEach((row) => {
    const key = `${row.vendor_key}\u0000${row.order_number}`;
    const entry = counts.get(key) ?? { items: 0, linked: 0, orderOnly: 0, created: 0, problems: 0 };
    counts.set(key, entry);
    entry.items += 1;
    if (row.status === 'problem') entry.problems += 1;
    else if (row.status === 'matched') entry.linked += 1;
    else if (row.status === 'new' && row.include) {
      const outcome = unmatchedOutcome(row);
      if (outcome === 'order_only' || outcome === 'recorded') entry.orderOnly += 1;
      else if (outcome === 'new') entry.created += 1;
    }
  });
  return counts;
};

interface Props {
  open: boolean;
  /** The dropped file. The dialog reads it as soon as it opens. */
  file: File | null;
  /** A photos zip dropped alongside the CSV. */
  photos?: File | null;
  /** Set by the per-vendor Upload button. */
  supplier?: Supplier | null;
  /** Called with `true` when something was imported, so the page can refresh. */
  onClose: (imported: boolean) => void;
  onImported?: (result: VendorCommitResult) => void;
}

const columnLabel = (field: string): string => COLUMN_FIELD_OPTIONS.find((option) => option.value === field)?.label ?? field;

const isSafeImageUrl = (value: unknown): value is string => typeof value === 'string' && /^https:\/\//i.test(value);

export default function VendorImportDialog({ open, file, photos = null, supplier = null, onClose, onImported }: Props) {
  const [phase, setPhase] = useState<Phase>('reading');
  const [vi, setVi] = useState<VendorImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VendorCommitResult | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState(PAGE);
  const [ordersVisible, setOrdersVisible] = useState(ORDER_PAGE);
  const [allWarnings, setAllWarnings] = useState(false);
  const [allResultWarnings, setAllResultWarnings] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Styles turned down per group in this opening. The plan does not echo them, and the answer replaces the list.
  const [rejectedStyles, setRejectedStyles] = useState<Record<string, string[]>>({});
  const { currentRole } = useSelector((state) => state.auth);
  const companyId = currentRole?.company_id ? String(currentRole.company_id) : null;

  const startedFor = useRef<File | null>(null);
  const idempotencyKey = useRef('');

  // Read the file once per opening. The ref stops React's double effect run from
  // posting the same file twice.
  useEffect(() => {
    if (!open || !file) {
      startedFor.current = null;
      return;
    }
    if (startedFor.current === file) return;
    startedFor.current = file;
    idempotencyKey.current = newIdempotencyKey('vendor-import');
    setPhase('reading');
    setVi(null);
    setError(null);
    setResult(null);
    setAnswers({});
    setVisible(PAGE);
    setOrdersVisible(ORDER_PAGE);
    setAllWarnings(false);
    setNotice(null);
    setRejectedStyles({});
    createVendorImport(file, { photos, supplierId: supplier?.id ?? null })
      .then((created) => {
        setVi(created);
        setPhase('ready');
      })
      .catch((err) => {
        setError(describeImportError(err));
        setPhase('failed');
      });
  }, [open, file, photos, supplier]);

  // Vendors and stores are needed only to answer a question, but they are cheap.
  useEffect(() => {
    if (!open) return;
    listSuppliers(supplierListQuery())
      .then((rows) => setSuppliers(sortSuppliersByName(rows)))
      .catch(() => setSuppliers([]));
    listLocations()
      .then((rows) => setLocations(rows))
      .catch(() => setLocations([]));
  }, [open]);

  const supplierNames = useMemo(() => Object.fromEntries(suppliers.map((row) => [row.id, row.name])), [suppliers]);
  const questions = useMemo(() => (vi ? buildQuestions(vi, supplierNames) : []), [vi, supplierNames]);
  const entries = useMemo(() => (vi ? previewEntries(vi.plan) : []), [vi]);
  const orderCounts = useMemo(() => (vi ? countByOrder(vi.plan) : new Map<string, OrderCounts>()), [vi]);

  const patch = useCallback(
    async (change: VendorImportPatch) => {
      if (!vi) return;
      setBusy(true);
      setError(null);
      try {
        setVi(await updateVendorImport(vi.id, change));
      } catch (err) {
        setError(describeImportError(err));
      } finally {
        setBusy(false);
      }
    },
    [vi]
  );

  const submit = async () => {
    if (!vi || !canImport(vi.plan)) return;
    setPhase('importing');
    setError(null);
    try {
      const committed = await commitVendorImport(vi.id, idempotencyKey.current);
      setResult(committed);
      setPhase('done');
      onImported?.(committed);
    } catch (err) {
      // A second drop with nothing to link: the server's own sentence, shown as a plain message.
      const nothing = nothingImportedMessage(err);
      if (nothing) {
        setNotice(nothing);
        setPhase('nothing');
        return;
      }
      setError(describeImportError(err));
      setPhase('ready');
      // A 409 means the server's plan moved on (answers needed, or another tab got
      // there first). Show what it holds now rather than the stale preview.
      getVendorImport(vi.id)
        .then(setVi)
        .catch(() => undefined);
    }
  };

  const close = () => onClose(phase === 'done');

  // -------------------------------------------------------------------------
  // Pieces
  // -------------------------------------------------------------------------

  const renderQuestion = (question: Question, index: number) => {
    if (question.kind === 'column') {
      const value = answers[question.header] ?? question.guess ?? '';
      return (
        <Paper key={`c-${question.header}`} variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={1.5}>
            <Typography variant="subtitle2">
              What is the column &quot;{question.header}&quot;?
              {question.neededFor ? ` We need it for ${columnLabel(question.neededFor).toLowerCase()}.` : ''}
            </Typography>
            {question.samples.length > 0 && (
              <Typography variant="caption" color="text.secondary">
                Examples: {question.samples.slice(0, 4).join(', ')}
              </Typography>
            )}
            <Stack direction="row" spacing={1}>
              <TextField
                select
                size="small"
                label={question.guess ? 'Our best guess' : 'Pick one'}
                value={value}
                onChange={(event) => setAnswers((current) => ({ ...current, [question.header]: event.target.value }))}
                sx={{ minWidth: 260 }}
              >
                {COLUMN_FIELD_OPTIONS.map((option) => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </TextField>
              <Button variant="contained" disabled={!value || busy} onClick={() => patch({ columns: { [question.header]: value } })}>
                Use this
              </Button>
            </Stack>
          </Stack>
        </Paper>
      );
    }

    if (question.kind === 'vendor') {
      return (
        <Paper key={`v-${question.vendorKey}`} variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={1.5}>
            <Typography variant="subtitle2">{describeVendorQuestion(question)}</Typography>
            <Stack direction="row" spacing={1}>
              <Button
                variant="contained"
                disabled={busy || !question.suggestedSupplierId}
                onClick={() => patch({ vendors: { [question.vendorKey]: question.suggestedSupplierId as string } })}
              >
                Same vendor
              </Button>
              <Button variant="outlined" disabled={busy} onClick={() => patch({ vendors: { [question.vendorKey]: 'create' } })}>
                New vendor
              </Button>
            </Stack>
          </Stack>
        </Paper>
      );
    }

    if (question.kind === 'supplier') {
      const value = answers.__supplier ?? '';
      return (
        <Paper key={`s-${index}`} variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={1.5}>
            <Typography variant="subtitle2">This file does not say which vendor it is from. Which vendor is it?</Typography>
            <Stack direction="row" spacing={1}>
              <TextField
                select
                size="small"
                label="Vendor"
                value={value}
                onChange={(event) => setAnswers((current) => ({ ...current, __supplier: event.target.value }))}
                sx={{ minWidth: 260 }}
                helperText={suppliers.length === 0 ? 'Add the vendor first, then drop the file again.' : undefined}
              >
                {suppliers.map((row) => (
                  <MenuItem key={row.id} value={row.id}>
                    {row.name}
                  </MenuItem>
                ))}
              </TextField>
              <Button variant="contained" disabled={!value || busy} onClick={() => patch({ supplier: value })}>
                Use this vendor
              </Button>
            </Stack>
          </Stack>
        </Paper>
      );
    }

    const value = answers.__destination ?? '';
    return (
      <Paper key={`d-${index}`} variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={1.5}>
          <Typography variant="subtitle2">Which store is this order coming to?</Typography>
          <Stack direction="row" spacing={1}>
            <TextField
              select
              size="small"
              label="Store"
              value={value}
              onChange={(event) => setAnswers((current) => ({ ...current, __destination: event.target.value }))}
              sx={{ minWidth: 260 }}
            >
              {locations.map((row) => (
                <MenuItem key={row.id} value={row.id}>
                  {row.name}
                </MenuItem>
              ))}
            </TextField>
            <Button variant="contained" disabled={!value || busy} onClick={() => patch({ destination: value })}>
              Use this store
            </Button>
          </Stack>
        </Stack>
      </Paper>
    );
  };

  const renderRow = (row: VendorPlanRow, plan: VendorPlan) => {
    const delivered = (row.mode ?? plan.mode) === 'delivered';
    const chip = rowStatusChip(row);
    const imageUrl = row.fields?.image_url;
    // Delivered: the item keeps its own cost whatever the tick, so only retail can be applied.
    const costKept = delivered && Boolean(row.cost_kept);
    const tickable = row.price_change?.retail_price || (row.price_change?.cost && !costKept);
    const priceChange = row.price_change?.cost || row.price_change?.retail_price;
    const option = [row.color, row.size].filter(Boolean).join(' / ') || row.option_name;
    return (
      <TableRow key={`${row.row_number}-${row.external_key}`} hover sx={{ opacity: row.include ? 1 : 0.5 }}>
        <TableCell padding="checkbox">
          <Checkbox
            size="small"
            checked={row.include}
            disabled={busy || row.status === 'skipped'}
            onChange={(event) => patch({ rows: { [row.row_number]: { include: event.target.checked } } })}
            inputProps={{ 'aria-label': `Include ${row.title}` }}
          />
        </TableCell>
        <TableCell sx={{ width: 48 }}>
          {isSafeImageUrl(imageUrl) ? <Avatar variant="rounded" src={imageUrl} alt="" sx={{ width: 32, height: 32 }} /> : null}
        </TableCell>
        <TableCell>
          <Typography variant="body2">{row.title || '-'}</Typography>
          {row.problem && (
            <Typography variant="caption" color="warning.main">
              {row.problem}
            </Typography>
          )}
        </TableCell>
        <TableCell>
          <VendorImportMatchCell
            row={row}
            busy={busy}
            companyId={companyId}
            onChange={(flags) => patch({ rows: { [row.row_number]: flags } })}
          />
        </TableCell>
        <TableCell>
          {option || ''}
          {row.source_row ? (
            <Typography variant="caption" color="text.secondary" display="block">
              From the pack on row {row.source_row}
            </Typography>
          ) : null}
        </TableCell>
        <TableCell>{row.sku || row.style_code || ''}</TableCell>
        <TableCell>{row.barcode || ''}</TableCell>
        <TableCell align="right">{row.quantity ?? ''}</TableCell>
        <TableCell align="right">{row.cost ? formatMoney(row.cost) : ''}</TableCell>
        <TableCell align="right">
          {row.retail_price ? formatMoney(row.retail_price) : ''}
          {priceChange && (
            <Stack>
              {row.price_change.cost &&
                (costKept ? (
                  <Typography variant="caption" color="text.secondary">
                    Your cost {formatMoney(row.price_change.cost[0])} is kept; invoice {formatMoney(row.price_change.cost[1])}
                  </Typography>
                ) : (
                  <Typography variant="caption" color="text.secondary">
                    Cost {formatMoney(row.price_change.cost[0])} to {formatMoney(row.price_change.cost[1])}
                  </Typography>
                ))}
              {row.price_change.retail_price && (
                <Typography variant="caption" color="text.secondary">
                  Retail {formatMoney(row.price_change.retail_price[0])} to {formatMoney(row.price_change.retail_price[1])}
                </Typography>
              )}
              {tickable && (
                <Stack direction="row" alignItems="center">
                  <Checkbox
                    size="small"
                    checked={row.apply_price_change}
                    disabled={busy}
                    onChange={(event) => patch({ rows: { [row.row_number]: { apply_price_change: event.target.checked } } })}
                    inputProps={{ 'aria-label': `Use file price for ${row.title}` }}
                  />
                  <Typography variant="caption">{costKept ? 'Use file retail price' : 'Use file price'}</Typography>
                </Stack>
              )}
            </Stack>
          )}
        </TableCell>
        <TableCell>
          <Tooltip title={chip.hint}>
            <Chip size="small" label={chip.label} color={chip.color} variant={chip.color === 'default' ? 'outlined' : 'filled'} />
          </Tooltip>
        </TableCell>
      </TableRow>
    );
  };

  const renderPreview = (current: VendorImport) => {
    const { plan, understanding } = current;
    const unused = Object.entries(understanding.columns ?? {}).filter(([, choice]) => choice.field === 'ignore');
    const vendorName = (key: string) => plan.vendors.find((entry) => entry.key === key);
    const noChange = describeNoChange(plan);
    const shown = entries.slice(0, visible);
    const everyMode = sharedMode(plan);
    const everyDefault = sharedModeDefault(plan);
    const orderDates = describeOrderDates(plan);
    const anyShipped = plan.orders.some((order) => order.shipped_on);
    const anyDelivered = plan.orders.some((order) => order.delivered_on);
    // The plan's notes, then the reader's. The server can say one twice (once per sheet read), so each is shown once.
    const warnings = Array.from(new Set([...(plan.warnings ?? []), ...(understanding.warnings ?? [])]));
    const freight = describeFreight(plan);
    const costsKept = describeCostsKept(plan);
    const acceptAll = acceptAllLabel(plan);

    return (
      <Stack spacing={2}>
        <Typography variant="subtitle1">{describePlanSummary(plan)}</Typography>
        {freight && (
          <Typography variant="body2" color="text.secondary">
            {freight}
          </Typography>
        )}
        {plan.kind === 'order' && plan.mode && (
          <Stack spacing={0.5}>
            {plan.orders.length > 1 && (
              <Typography variant="body2" color="text.secondary">
                Set every order in this file to:
              </Typography>
            )}
            <RadioGroup
              value={everyMode ?? ''}
              onChange={(event) => patch({ mode: event.target.value as VendorImportMode })}
              aria-label={plan.orders.length > 1 ? 'What every order in this file is' : 'What this order is'}
            >
              {MODE_OPTIONS.map((option) => (
                <FormControlLabel
                  key={option.value}
                  value={option.value}
                  disabled={busy}
                  control={<Radio size="small" />}
                  label={
                    <Stack>
                      <Typography variant="body2">
                        {option.label}
                        {everyDefault === option.value ? ' (suggested for this file)' : ''}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {option.help}
                      </Typography>
                    </Stack>
                  }
                  sx={{ alignItems: 'flex-start', '& .MuiRadio-root': { pt: 0.25 } }}
                />
              ))}
            </RadioGroup>
            {everyMode === null && (
              <Typography variant="caption" color="text.secondary">
                The orders in this file differ: {plan.summary.delivered_orders ?? 0} already delivered and{' '}
                {plan.summary.on_order_orders ?? 0} on order. Each order shows its own below, and you can change it there.
              </Typography>
            )}
          </Stack>
        )}
        {costsKept && <Alert severity="info">{costsKept}</Alert>}
        {(allWarnings ? warnings : warnings.slice(0, WARNING_LIMIT)).map((warning) => (
          <Alert key={warning} severity="info">
            {warning}
          </Alert>
        ))}
        {warnings.length > WARNING_LIMIT && (
          <Box>
            <Button size="small" onClick={() => setAllWarnings((value) => !value)}>
              {allWarnings ? 'Show fewer notes' : `Show ${warnings.length - WARNING_LIMIT} more notes`}
            </Button>
          </Box>
        )}
        {plan.summary.problems > 0 && (
          <Alert severity="warning">
            {plan.summary.problems === 1
              ? '1 row needs a look and will be left out.'
              : `${plan.summary.problems} rows need a look and will be left out.`}{' '}
            The rest will import.
          </Alert>
        )}
        {understanding.degraded && (
          <Alert severity="info">Our reader could not be reached, so we asked you instead. Check the columns below.</Alert>
        )}
        {noChange && <Alert severity="info">{noChange}</Alert>}

        {orderDates && (
          <Typography variant="body2" color="text.secondary">
            {orderDates}
          </Typography>
        )}
        {plan.orders.length > 0 && (
          <TableContainer sx={{ maxHeight: 420 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell>Vendor</TableCell>
                  <TableCell>Order</TableCell>
                  <TableCell>Ordered</TableCell>
                  {anyShipped && <TableCell>Shipped</TableCell>}
                  {anyDelivered && <TableCell>Delivered</TableCell>}
                  {anyDelivered && <TableCell align="right">Days</TableCell>}
                  <TableCell>Booked ahead</TableCell>
                  <TableCell align="right">Items</TableCell>
                  <TableCell align="right">Linked</TableCell>
                  <TableCell align="right">Order only</TableCell>
                  <TableCell align="right">New items</TableCell>
                  <TableCell align="right">Problems</TableCell>
                  <TableCell>What happens</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {plan.orders.slice(0, ordersVisible).map((order) => {
                  const counts = orderCounts.get(`${order.vendor_key}\u0000${order.order_number}`);
                  const vendor = vendorName(order.vendor_key);
                  const written = orderIsWritten(order);
                  const mode = orderMode(order, plan);
                  const reason = bookedAheadReason(order);
                  return (
                    <TableRow key={order.key ?? `${order.vendor_key}-${order.po_number}`}>
                      <TableCell>
                        {vendor?.name ?? order.vendor_key}
                        {vendor?.action === 'create' ? ' (new)' : ''}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{order.po_number}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{order.order_date ?? ''}</TableCell>
                      {anyShipped && <TableCell sx={{ whiteSpace: 'nowrap' }}>{order.shipped_on ?? ''}</TableCell>}
                      {anyDelivered && <TableCell sx={{ whiteSpace: 'nowrap' }}>{order.delivered_on ?? ''}</TableCell>}
                      {anyDelivered && <TableCell align="right">{order.days_to_deliver ?? ''}</TableCell>}
                      <TableCell sx={{ minWidth: reason ? 320 : 150 }}>
                        {written && order.key ? (
                          <Stack>
                            <FormControlLabel
                              control={
                                <Checkbox
                                  size="small"
                                  checked={Boolean(order.booked_ahead)}
                                  disabled={busy}
                                  onChange={(event) => patch({ orders: { [order.key as string]: { booked_ahead: event.target.checked } } })}
                                  inputProps={{ 'aria-label': `${order.po_number} was booked ahead` }}
                                />
                              }
                              label={<Typography variant="caption">Booked ahead</Typography>}
                            />
                            {reason && order.booked_ahead && (
                              <Typography variant="caption" color="text.secondary">
                                {reason}
                              </Typography>
                            )}
                            {reason && !order.booked_ahead && (
                              <Typography variant="caption" color="text.secondary">
                                You unticked this, so it counts toward the delivery time.
                              </Typography>
                            )}
                          </Stack>
                        ) : order.booked_ahead ? (
                          <Typography variant="caption">Booked ahead</Typography>
                        ) : null}
                      </TableCell>
                      <TableCell align="right">{counts?.items ?? 0}</TableCell>
                      <TableCell align="right">{counts?.linked ?? 0}</TableCell>
                      <TableCell align="right">{counts?.orderOnly ?? 0}</TableCell>
                      <TableCell align="right">{counts?.created ?? 0}</TableCell>
                      <TableCell align="right">{counts?.problems ?? 0}</TableCell>
                      <TableCell>
                        <Stack spacing={0.5}>
                          <Typography variant="body2">{describeOrderState(order, plan)}</Typography>
                          {written && order.key && mode && plan.orders.length > 1 && (
                            <TextField
                              select
                              size="small"
                              value={mode}
                              disabled={busy}
                              onChange={(event) =>
                                patch({ orders: { [order.key as string]: { mode: event.target.value as VendorImportMode } } })
                              }
                              inputProps={{ 'aria-label': `What ${order.po_number} is` }}
                              sx={{ minWidth: 170 }}
                            >
                              {MODE_OPTIONS.map((option) => (
                                <MenuItem key={option.value} value={option.value}>
                                  {option.label}
                                  {order.mode_default === option.value ? ' (suggested)' : ''}
                                </MenuItem>
                              ))}
                            </TextField>
                          )}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {plan.orders.length > ordersVisible && (
          <Box>
            <Button size="small" onClick={() => setOrdersVisible((count) => count + ORDER_PAGE)}>
              Show more orders ({plan.orders.length - ordersVisible} left)
            </Button>
          </Box>
        )}

        <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
          <Typography variant="body2">{describeRowCounts(plan)}</Typography>
          {acceptAll && (
            <Button size="small" variant="outlined" disabled={busy} onClick={() => patch({ accept: confidentRows(plan) })}>
              {acceptAll}
            </Button>
          )}
        </Stack>
        <TableContainer sx={{ maxHeight: 480 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" />
                <TableCell />
                <TableCell>Name</TableCell>
                <TableCell>Match</TableCell>
                <TableCell>Option</TableCell>
                <TableCell>SKU</TableCell>
                <TableCell>Barcode</TableCell>
                <TableCell align="right">Qty</TableCell>
                <TableCell align="right">Cost</TableCell>
                <TableCell align="right">Retail</TableCell>
                <TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.map((entry) =>
                entry.kind === 'row' ? (
                  renderRow(entry.row, plan)
                ) : (
                  <VendorImportStyleBlock
                    key={`style-${entry.block.group.vendor_key}-${entry.block.group.style_key}`}
                    block={entry.block}
                    busy={busy}
                    companyId={companyId}
                    colSpan={ROW_COLUMNS}
                    rejected={rejectedStyles[entry.block.group.style_key] ?? []}
                    onPatch={(rows) => patch({ rows })}
                    onReject={(productId) =>
                      setRejectedStyles((earlier) => ({
                        ...earlier,
                        [entry.block.group.style_key]: [...(earlier[entry.block.group.style_key] ?? []), productId]
                      }))
                    }
                    renderRow={(row) => renderRow(row, plan)}
                  />
                )
              )}
            </TableBody>
          </Table>
        </TableContainer>
        {entries.length > visible && (
          <Box>
            <Button size="small" onClick={() => setVisible((count) => count + PAGE)}>
              Show more ({entries.length - visible} left)
            </Button>
          </Box>
        )}

        {unused.length > 0 && (
          <Stack spacing={1}>
            <Typography variant="subtitle2">Columns we did not use</Typography>
            {unused.map(([header]) => (
              <Stack key={header} direction="row" spacing={1} alignItems="center">
                <Typography variant="body2" sx={{ minWidth: 180 }}>
                  &quot;{header}&quot;
                </Typography>
                <TextField
                  select
                  size="small"
                  value="ignore"
                  disabled={busy}
                  onChange={(event) => patch({ columns: { [header]: event.target.value } })}
                  sx={{ minWidth: 220 }}
                >
                  {COLUMN_FIELD_OPTIONS.map((option) => (
                    <MenuItem key={option.value} value={option.value}>
                      {option.label}
                    </MenuItem>
                  ))}
                </TextField>
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>
    );
  };

  // -------------------------------------------------------------------------
  // Dialog
  // -------------------------------------------------------------------------

  let body: React.ReactNode;
  if (phase === 'reading') {
    body = (
      <Stack alignItems="center" spacing={2} sx={{ py: 6 }}>
        <CircularProgress />
        <Typography>Reading your file</Typography>
      </Stack>
    );
  } else if (phase === 'failed') {
    body = <Alert severity="error">{error}</Alert>;
  } else if (phase === 'importing') {
    body = (
      <Stack alignItems="center" spacing={2} sx={{ py: 6 }}>
        <CircularProgress />
        <Typography>Importing</Typography>
      </Stack>
    );
  } else if (phase === 'nothing') {
    body = <Alert severity="info">{notice}</Alert>;
  } else if (phase === 'done' && result) {
    const resultWarnings = Array.from(new Set(result.warnings ?? []));
    body = (
      <Stack spacing={2}>
        <Alert severity="success">{describeCommitResult(result)}</Alert>
        {(allResultWarnings ? resultWarnings : resultWarnings.slice(0, WARNING_LIMIT)).map((warning) => (
          <Alert key={warning} severity="warning">
            {warning}
          </Alert>
        ))}
        {resultWarnings.length > WARNING_LIMIT && (
          <Box>
            <Button size="small" onClick={() => setAllResultWarnings((value) => !value)}>
              {allResultWarnings ? 'Show fewer notes' : `Show ${resultWarnings.length - WARNING_LIMIT} more notes`}
            </Button>
          </Box>
        )}
      </Stack>
    );
  } else if (vi) {
    body = (
      <Stack spacing={2}>
        {error && (
          <Alert severity="error" onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {/* A re-plan of a large file takes a moment. The preview stays readable and scrollable while it runs. */}
        <LinearProgress sx={{ visibility: busy ? 'visible' : 'hidden' }} aria-hidden={!busy} />
        {questions.length > 0 ? (
          <>
            <Typography variant="body2" color="text.secondary">
              A quick question or two before we show you the preview. Nothing has been saved yet.
            </Typography>
            {questions.map(renderQuestion)}
          </>
        ) : (
          renderPreview(vi)
        )}
      </Stack>
    );
  }

  return (
    <Dialog open={open} onClose={phase === 'importing' ? undefined : close} maxWidth="lg" fullWidth>
      <DialogTitle>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline">
          <span>{supplier ? `Import a file for ${supplier.name}` : 'Import vendor file'}</span>
          <Typography variant="caption" color="text.secondary">
            {vi?.filename ?? file?.name ?? ''}
          </Typography>
        </Stack>
      </DialogTitle>
      <DialogContent>{body}</DialogContent>
      <DialogActions>
        {phase === 'done' || phase === 'nothing' ? (
          <Button variant="contained" onClick={close}>
            {phase === 'done' ? 'Done' : 'Close'}
          </Button>
        ) : (
          <>
            <Button onClick={close} disabled={phase === 'importing'}>
              Cancel
            </Button>
            {phase === 'ready' && vi && questions.length === 0 && (
              <Button variant="contained" onClick={submit} disabled={busy || !canImport(vi.plan)}>
                {importButtonLabel(vi.plan)}
              </Button>
            )}
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
