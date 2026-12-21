// views/inventory/Suppliers.tsx
//
// Who a purchase order goes to: lead time, terms, and the optional link to a
// QuickBooks or Square vendor record.
//
// This is deliberately NOT the /vendors screen. A supplier carries a lead time
// and payment terms that neither mirror has, and a boutique's buying list is not
// the same shape as its accounts-payable vendor list. The link exists so the two
// can be reconciled where the merchant maintains both.
//
// This is also the one place a vendor file comes in (a Faire export, a line sheet,
// an order). A drop zone on top and each vendor's Upload button open the same
// import dialog, and the orders it creates show under Incoming orders until they
// are received.
//
// Two behaviours the API forces on this screen, both handled in purchasing.ts:
//   * Deleting deactivates. There is no hard delete, and the response is a 200
//     carrying the updated object rather than a 204.
//   * open_po_count is a real number ONLY on the list response. Every other
//     response returns null, so a row refreshed from a PATCH must not overwrite
//     the count it already had — mergeSupplierResponse exists for that.

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  Switch,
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
import { IconCloudUpload, IconPlus, IconRefresh, IconRepeat, IconTrash, IconUpload } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';

import MainCard from 'ui-component/cards/MainCard';

import IncomingOrders from './IncomingOrders';
import RuleProposalsReview from './RuleProposalsReview';
import VendorImportDialog from './VendorImportDialog';
import { VENDOR_ACTION, recurringError, recurringPayload, vendorConfirm, vendorDone, vendorNone, vendorStyleCount } from './recurring';
import { RECURRING_QUERY_KEY } from './useRecurringSummary';
import { setRecurring } from 'api/inventoryRecurring.api';
import { listProducts } from 'api/inventoryStock.api';

import { Supplier, createSupplier, deactivateSupplier, listSuppliers, updateSupplier } from 'api/inventoryPurchasing.api';

import {
  describeOpenPos,
  describePurchasingError,
  describeVendorLink,
  mergeSupplierResponse,
  sortSuppliersByName,
  supplierListQuery
} from './purchasing';
import {
  REORDER_POLICY_OPTIONS,
  emptyRulesDraft,
  rulesDraftFrom,
  rulesErrors,
  rulesSummary,
  toPayload as rulesToPayload,
  LEAD_RANGE_CAPTION,
  LEAD_RANGE_COLUMN,
  LEAD_RANGE_HELP,
  LEAD_RANGE_LABEL,
  leadRangeDraftFrom,
  leadRangeError,
  leadRangePayload,
  deliveryTimeNote,
  deliveryTimeWords,
  type ReorderPolicy,
  type VendorRulesDraft
} from './vendorRules';
import { describeCommitResult, pickDroppedFiles, type VendorCommitResult } from './vendorImport';

interface SupplierDraft extends VendorRulesDraft {
  name: string;
  contact_name: string;
  email: string;
  phone: string;
  /** The delivery range (recurring items R7): both ends or neither. */
  lead_time_min_days: string;
  lead_time_max_days: string;
  payment_terms: string;
  notes: string;
}

const emptyDraft = (): SupplierDraft => ({
  name: '',
  contact_name: '',
  email: '',
  phone: '',
  lead_time_min_days: '',
  lead_time_max_days: '',
  payment_terms: '',
  notes: '',
  ...emptyRulesDraft()
});

const draftFrom = (supplier: Supplier): SupplierDraft => ({
  name: supplier.name,
  contact_name: supplier.contact_name,
  email: supplier.email,
  phone: supplier.phone,
  lead_time_min_days: leadRangeDraftFrom(supplier).min,
  lead_time_max_days: leadRangeDraftFrom(supplier).max,
  payment_terms: supplier.payment_terms,
  notes: supplier.notes,
  ...rulesDraftFrom(supplier)
});

export default function Suppliers() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [busy, setBusy] = useState(false);

  const [editing, setEditing] = useState<Supplier | null>(null);
  const [draft, setDraft] = useState<SupplierDraft>(emptyDraft());
  const [formOpen, setFormOpen] = useState(false);
  // The file import. `supplier` is set by a vendor's own Upload button and left
  // null by the drop zone, where the file names its vendors itself.
  const [importTarget, setImportTarget] = useState<{ file: File; photos: File | null; supplier: Supplier | null } | null>(null);
  const [incomingKey, setIncomingKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // The list endpoint annotates a count, which makes it a GROUP BY query and
      // silently drops the model's default ordering — so sort here.
      setSuppliers(sortSuppliersByName(await listSuppliers(supplierListQuery({ includeInactive }))));
      setError(null);
    } catch (err) {
      setError(describePurchasingError(err));
    } finally {
      setLoading(false);
    }
  }, [includeInactive]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setDraft(emptyDraft());
    setFormOpen(true);
  };

  const openEdit = (supplier: Supplier) => {
    setEditing(supplier);
    setDraft(draftFrom(supplier));
    setFormOpen(true);
  };

  const leadTimeError = useMemo(
    () => leadRangeError(draft.lead_time_min_days, draft.lead_time_max_days),
    [draft.lead_time_min_days, draft.lead_time_max_days]
  );

  const ruleErrors = useMemo(() => rulesErrors(draft), [draft]);
  const hasRuleErrors = Object.keys(ruleErrors).length > 0;

  const submit = async () => {
    if (!draft.name.trim() || leadTimeError || hasRuleErrors) return;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: draft.name.trim(),
        contact_name: draft.contact_name.trim(),
        email: draft.email.trim(),
        phone: draft.phone.trim(),
        // The range, not the old single figure: the server writes that from the slow end (recurring items R3).
        ...leadRangePayload(draft.lead_time_min_days, draft.lead_time_max_days),
        payment_terms: draft.payment_terms.trim(),
        notes: draft.notes.trim(),
        ...rulesToPayload(draft)
      };
      if (editing) {
        const updated = await updateSupplier(editing.id, payload);
        // The PATCH response carries open_po_count: null. Folding it in naively
        // would replace a real count with "unknown" on every save.
        setSuppliers((current) =>
          sortSuppliersByName(current.map((row) => (row.id === updated.id ? mergeSupplierResponse(row, updated) : row)))
        );
        setNotice(`${updated.name} saved.`);
      } else {
        await createSupplier(payload);
        setNotice(`${payload.name} added.`);
        await load();
      }
      setFormOpen(false);
    } catch (err) {
      setError(describePurchasingError(err));
    } finally {
      setBusy(false);
    }
  };

  // "Mark every style from this vendor as recurring" (R6): count first, confirm with the count, then one POST.
  const queryClient = useQueryClient();
  const [recurringTarget, setRecurringTarget] = useState<{ supplier: Supplier; question: string } | null>(null);

  const askRecurring = async (supplier: Supplier) => {
    setBusy(true);
    setError(null);
    try {
      const count = vendorStyleCount(await listProducts(), supplier.id);
      const question = vendorConfirm(supplier.name, count);
      if (question) setRecurringTarget({ supplier, question });
      else setNotice(vendorNone(supplier.name));
    } catch (err) {
      setError(recurringError(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmRecurring = async () => {
    const target = recurringTarget;
    const payload = target ? recurringPayload({ supplierId: target.supplier.id }, true) : null;
    if (!target || !payload) return;
    setBusy(true);
    setError(null);
    try {
      const body = await setRecurring(payload);
      setNotice(vendorDone(target.supplier.name, body));
      setRecurringTarget(null);
      await queryClient.invalidateQueries({ queryKey: RECURRING_QUERY_KEY });
    } catch (err) {
      setError(recurringError(err));
    } finally {
      setBusy(false);
    }
  };

  const deactivate = async (supplier: Supplier) => {
    setBusy(true);
    setError(null);
    try {
      const updated = await deactivateSupplier(supplier.id);
      setNotice(`${updated.name} deactivated. Its purchase-order history is kept.`);
      await load();
    } catch (err) {
      // Refused while any PO is open — a supplier with order history must stay
      // resolvable, so the API will not let it go.
      setError(describePurchasingError(err));
    } finally {
      setBusy(false);
    }
  };

  const onDrop = useCallback((accepted: File[]) => {
    const picked = pickDroppedFiles(accepted);
    if (picked.error) {
      setError(picked.error);
      return;
    }
    if (picked.file) {
      setError(null);
      setImportTarget({ file: picked.file, photos: picked.photos, supplier: null });
    }
  }, []);

  const dropzone = useDropzone({
    onDrop,
    multiple: true,
    noClick: false,
    // A rejected type is explained by pickDroppedFiles, so accept anything here.
    disabled: busy
  });

  const startVendorUpload = (supplier: Supplier, files: File[]) => {
    const picked = pickDroppedFiles(files);
    if (picked.error) {
      setError(picked.error);
      return;
    }
    if (picked.file) {
      setError(null);
      setImportTarget({ file: picked.file, photos: picked.photos, supplier });
    }
  };

  const onImported = (result: VendorCommitResult) => {
    setNotice(describeCommitResult(result));
    setIncomingKey((key) => key + 1);
    // An import can add vendors and open orders: the table's counts move too.
    load();
  };

  return (
    <Stack spacing={2}>
      <Box
        {...dropzone.getRootProps()}
        sx={{
          border: 2,
          borderStyle: 'dashed',
          borderColor: dropzone.isDragActive ? 'primary.main' : 'divider',
          bgcolor: dropzone.isDragActive ? 'action.hover' : 'transparent',
          borderRadius: 2,
          p: 3,
          textAlign: 'center',
          cursor: busy ? 'default' : 'pointer'
        }}
      >
        <input {...dropzone.getInputProps()} aria-label="Drop a vendor file" />
        <Stack alignItems="center" spacing={0.5}>
          <IconCloudUpload size={28} />
          <Typography variant="subtitle1">Drop a vendor file here</Typography>
          <Typography variant="caption" color="text.secondary">
            A Faire export, a line sheet, or an order (CSV, Excel or PDF). Add a zip of photos beside it if you have one. Nothing is saved
            until you confirm.
          </Typography>
        </Stack>
      </Box>

      {/* A receipt that completes an order drops it from the Open orders count. */}
      <IncomingOrders refreshKey={incomingKey} onReceived={() => load()} />

      <MainCard
        title="Vendors"
        secondary={
          <Stack direction="row" spacing={1} alignItems="center">
            {(loading || busy) && <CircularProgress size={18} />}
            <RuleProposalsReview kind="vendor_rule" vendors={suppliers} onChanged={load} />
            <Tooltip title="Reload">
              <IconButton size="small" onClick={load}>
                <IconRefresh size={18} />
              </IconButton>
            </Tooltip>
            <Button size="small" variant="contained" startIcon={<IconPlus size={16} />} onClick={openCreate}>
              Add vendor
            </Button>
          </Stack>
        }
      >
        <Stack spacing={2}>
          <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
            <FormControlLabel
              control={<Switch size="small" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} />}
              label="Show deactivated"
            />
            <Box flexGrow={1} />
            <Typography variant="caption" color="text.secondary">
              {LEAD_RANGE_CAPTION}
            </Typography>
          </Stack>

          {error && (
            <Alert severity="error" onClose={() => setError(null)}>
              {error}
            </Alert>
          )}
          {notice && (
            <Alert severity="success" onClose={() => setNotice(null)}>
              {notice}
            </Alert>
          )}

          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Vendor</TableCell>
                  <TableCell>Contact</TableCell>
                  <TableCell align="right">{LEAD_RANGE_COLUMN}</TableCell>
                  <TableCell>Terms</TableCell>
                  <TableCell sx={{ minWidth: 220 }}>Rules</TableCell>
                  <TableCell>Accounting link</TableCell>
                  <TableCell>Open orders</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {suppliers.length === 0 && !loading && (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <Typography variant="body2" color="text.secondary">
                        No vendors yet. Add one before raising a purchase order.
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
                {suppliers.map((supplier) => (
                  <TableRow key={supplier.id} hover sx={{ opacity: supplier.is_active ? 1 : 0.6 }}>
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Stack>
                          <Typography variant="body2">{supplier.name}</Typography>
                          {supplier.description && (
                            <Typography variant="caption" color="text.secondary">
                              {supplier.description}
                            </Typography>
                          )}
                        </Stack>
                        {!supplier.is_active && <Chip size="small" variant="outlined" label="Deactivated" />}
                      </Stack>
                    </TableCell>
                    <TableCell>
                      <Stack>
                        <Typography variant="caption">{supplier.contact_name || '—'}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {supplier.email || supplier.phone || ''}
                        </Typography>
                      </Stack>
                    </TableCell>
                    <TableCell align="right">{deliveryTimeWords(supplier)}</TableCell>
                    <TableCell>{supplier.payment_terms || '—'}</TableCell>
                    <TableCell>
                      <Typography variant="caption">{rulesSummary(supplier) || '—'}</Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="caption">{describeVendorLink(supplier)}</Typography>
                    </TableCell>
                    <TableCell>
                      {/* An em dash here means "not asked", not "none". */}
                      <Typography variant="caption">{describeOpenPos(supplier.open_po_count)}</Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        <Button size="small" onClick={() => openEdit(supplier)} disabled={busy}>
                          Edit
                        </Button>
                        <Tooltip title="Upload a file from this vendor (CSV, Excel or PDF). You see a preview first, and no price is overwritten.">
                          <IconButton size="small" component="label" disabled={busy}>
                            <IconUpload size={16} />
                            <input
                              hidden
                              type="file"
                              multiple
                              accept=".csv,.xlsx,.pdf,.zip,text/csv"
                              onChange={(event) => {
                                const files = Array.from(event.target.files ?? []);
                                if (files.length > 0) startVendorUpload(supplier, files);
                                // Clear so re-picking the same file fires again.
                                event.target.value = '';
                              }}
                            />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={VENDOR_ACTION}>
                          <IconButton size="small" aria-label={VENDOR_ACTION} onClick={() => void askRecurring(supplier)} disabled={busy}>
                            <IconRepeat size={16} />
                          </IconButton>
                        </Tooltip>
                        {supplier.is_active && (
                          <Tooltip title="Deactivate. History is kept, and this is refused while any order is open.">
                            <IconButton size="small" color="error" onClick={() => deactivate(supplier)} disabled={busy}>
                              <IconTrash size={16} />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Stack>
      </MainCard>

      <VendorImportDialog
        open={importTarget !== null}
        file={importTarget?.file ?? null}
        photos={importTarget?.photos ?? null}
        supplier={importTarget?.supplier ?? null}
        onClose={(imported) => {
          setImportTarget(null);
          // New vendors may have been created, and the open-order counts moved.
          if (imported) load();
        }}
        onImported={onImported}
      />

      <Dialog open={!!recurringTarget} onClose={() => setRecurringTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{VENDOR_ACTION}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{recurringTarget?.question}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRecurringTarget(null)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="contained" onClick={() => void confirmRecurring()} disabled={busy}>
            Mark recurring
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={formOpen} onClose={() => setFormOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editing ? `Edit ${editing.name}` : 'Add vendor'}</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid size={12}>
              <TextField
                fullWidth
                required
                label="Name"
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                helperText="Must be unique within the company."
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="Contact name"
                value={draft.contact_name}
                onChange={(event) => setDraft({ ...draft, contact_name: event.target.value })}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="Email"
                value={draft.email}
                onChange={(event) => setDraft({ ...draft, email: event.target.value })}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="Phone"
                value={draft.phone}
                onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
              />
            </Grid>
            <Grid size={12}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="body2">{LEAD_RANGE_LABEL}</Typography>
                <TextField
                  size="small"
                  sx={{ width: 88 }}
                  value={draft.lead_time_min_days}
                  onChange={(event) => setDraft({ ...draft, lead_time_min_days: event.target.value })}
                  error={Boolean(leadTimeError)}
                  inputProps={{ inputMode: 'numeric', 'aria-label': 'Fastest delivery, in days' }}
                />
                <Typography variant="body2">to</Typography>
                <TextField
                  size="small"
                  sx={{ width: 88 }}
                  value={draft.lead_time_max_days}
                  onChange={(event) => setDraft({ ...draft, lead_time_max_days: event.target.value })}
                  error={Boolean(leadTimeError)}
                  inputProps={{ inputMode: 'numeric', 'aria-label': 'Slowest delivery, in days' }}
                />
                <Typography variant="body2">days</Typography>
              </Stack>
              <Typography variant="caption" color={leadTimeError ? 'error' : 'text.secondary'} display="block" sx={{ mt: 0.5 }}>
                {leadTimeError ?? LEAD_RANGE_HELP}
              </Typography>
              {deliveryTimeNote(editing) && (
                <Typography variant="caption" color="text.secondary" display="block">
                  {deliveryTimeNote(editing)}
                </Typography>
              )}
            </Grid>
            <Grid size={12}>
              <TextField
                fullWidth
                label="Payment terms"
                value={draft.payment_terms}
                onChange={(event) => setDraft({ ...draft, payment_terms: event.target.value })}
                helperText="Free text — 'Net 30', '50% deposit', 'COD' are all real."
              />
            </Grid>
            <Grid size={12}>
              <TextField
                fullWidth
                label="What they sell"
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                helperText="A few words, for example 'Linen and denim'."
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="Minimum order, units"
                value={draft.min_order_units}
                onChange={(event) => setDraft({ ...draft, min_order_units: event.target.value })}
                error={Boolean(ruleErrors.min_order_units)}
                helperText={ruleErrors.min_order_units ?? 'Leave empty if there is none.'}
                inputProps={{ inputMode: 'numeric' }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="Minimum order, value"
                value={draft.min_order_value}
                onChange={(event) => setDraft({ ...draft, min_order_value: event.target.value })}
                error={Boolean(ruleErrors.min_order_value)}
                helperText={ruleErrors.min_order_value ?? 'Leave empty if there is none.'}
                inputProps={{ inputMode: 'decimal' }}
              />
            </Grid>
            <Grid size={12}>
              <TextField
                select
                fullWidth
                label="Can you reorder?"
                value={draft.reorder_policy}
                onChange={(event) => setDraft({ ...draft, reorder_policy: event.target.value as ReorderPolicy })}
                helperText="One order per season means one order covers the season, with no top-ups."
              >
                {REORDER_POLICY_OPTIONS.map((option) => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="Order this far ahead, days"
                value={draft.order_ahead_days}
                onChange={(event) => setDraft({ ...draft, order_ahead_days: event.target.value })}
                error={Boolean(ruleErrors.order_ahead_days)}
                helperText={ruleErrors.order_ahead_days ?? 'How long before delivery the order must go in.'}
                inputProps={{ inputMode: 'numeric' }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                label="One order lasts, days"
                value={draft.season_cover_days}
                onChange={(event) => setDraft({ ...draft, season_cover_days: event.target.value })}
                error={Boolean(ruleErrors.season_cover_days)}
                helperText={ruleErrors.season_cover_days ?? 'How long one order is meant to last.'}
                inputProps={{ inputMode: 'numeric' }}
              />
            </Grid>
            <Grid size={12}>
              <TextField
                fullWidth
                multiline
                minRows={2}
                label="Rules and agreements"
                value={draft.notes}
                onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFormOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="contained" onClick={submit} disabled={busy || !draft.name.trim() || Boolean(leadTimeError) || hasRuleErrors}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
