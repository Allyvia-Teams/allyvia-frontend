// views/inventory/VendorImportDialog.tsx
//
// Drop a vendor file, read the plan, answer anything still unsure, confirm.
//
//   reading  ->  questions (only when the server is unsure)  ->  preview  ->  importing  ->  done
//
// Nothing is written until the one Import button. The server decides what matched
// and what is new; this dialog only shows it, collects answers (each one a PATCH
// that returns a fresh plan) and sends the confirm. Words and button rules live in
// vendorImport.ts; the per-row match cell is VendorImportMatchCell.tsx. A confirm uses one idempotency key per opening of the dialog,
// so a double click or a second tab cannot create two sets of orders.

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
import {
  COLUMN_FIELD_OPTIONS,
  MODE_OPTIONS,
  acceptAllLabel,
  buildQuestions,
  canImport,
  confidentRows,
  describeCommitResult,
  describeCostsKept,
  describeFreight,
  describeImportError,
  describeNoChange,
  describePlanSummary,
  describeRowCounts,
  describeVendorQuestion,
  importButtonLabel,
  rowStatusChip,
  type Question,
  type VendorCommitResult,
  type VendorImport,
  type VendorImportMode,
  type VendorImportPatch,
  type VendorPlanRow
} from './vendorImport';

type Phase = 'reading' | 'ready' | 'importing' | 'done' | 'failed';

const PAGE = 100;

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

  const renderRow = (row: VendorPlanRow, delivered: boolean) => {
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
        <TableCell>{option || ''}</TableCell>
        <TableCell>{row.sku || ''}</TableCell>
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
    const shown = plan.rows.slice(0, visible);
    const delivered = plan.mode === 'delivered';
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
          <RadioGroup
            value={plan.mode}
            onChange={(event) => patch({ mode: event.target.value as VendorImportMode })}
            aria-label="What this order is"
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
                      {plan.mode_default === option.value ? ' (suggested for this file)' : ''}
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
        )}
        {costsKept && <Alert severity="info">{costsKept}</Alert>}
        {(plan.warnings ?? []).map((warning) => (
          <Alert key={warning} severity="info">
            {warning}
          </Alert>
        ))}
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
        {(understanding.warnings ?? []).map((warning) => (
          <Alert key={warning} severity="info">
            {warning}
          </Alert>
        ))}

        {plan.orders.length > 0 && (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Vendor</TableCell>
                  <TableCell>Order</TableCell>
                  <TableCell align="right">Items</TableCell>
                  <TableCell align="right">New</TableCell>
                  <TableCell align="right">Matched</TableCell>
                  <TableCell align="right">Problems</TableCell>
                  <TableCell>State</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {plan.orders.map((order) => {
                  const rows = plan.rows.filter((row) => row.vendor_key === order.vendor_key && row.order_number === order.order_number);
                  const vendor = vendorName(order.vendor_key);
                  return (
                    <TableRow key={`${order.vendor_key}-${order.po_number}`}>
                      <TableCell>
                        {vendor?.name ?? order.vendor_key}
                        {vendor?.action === 'create' ? ' (new)' : ''}
                      </TableCell>
                      <TableCell>{order.po_number}</TableCell>
                      <TableCell align="right">{rows.length}</TableCell>
                      <TableCell align="right">{rows.filter((row) => row.status === 'new').length}</TableCell>
                      <TableCell align="right">{rows.filter((row) => row.status === 'matched').length}</TableCell>
                      <TableCell align="right">{rows.filter((row) => row.status === 'problem').length}</TableCell>
                      <TableCell>
                        {order.state === 'unchanged' && 'Already imported'}
                        {order.state === 'locked' && 'Already received, left alone'}
                        {order.state === 'changed' && (delivered ? 'Will close the open order as delivered' : 'Will update the open order')}
                        {order.state === 'new' && (delivered ? 'New, recorded as delivered' : 'New order')}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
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
            <TableBody>{shown.map((row) => renderRow(row, delivered))}</TableBody>
          </Table>
        </TableContainer>
        {plan.rows.length > visible && (
          <Box>
            <Button size="small" onClick={() => setVisible((count) => count + PAGE)}>
              Show more ({plan.rows.length - visible} left)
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
  } else if (phase === 'done' && result) {
    body = (
      <Stack spacing={2}>
        <Alert severity="success">{describeCommitResult(result)}</Alert>
        {result.warnings.map((warning) => (
          <Alert key={warning} severity="warning">
            {warning}
          </Alert>
        ))}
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
        {phase === 'done' ? (
          <Button variant="contained" onClick={close}>
            Done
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
