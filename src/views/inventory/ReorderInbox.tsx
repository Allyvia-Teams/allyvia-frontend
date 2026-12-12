// views/inventory/ReorderInbox.tsx
//
// The reorder inbox: what to buy, how many, why, and what happens if you do not.
//
// THE ORDER ON SCREEN IS THE SERVER'S AND IS NEVER RE-DERIVED HERE.
// The list arrives sorted `forecast_stockout_date ASC nulls_last, -suggested_qty`.
// A null date means velocity is zero — "nothing is selling, so it never runs
// out" — which is the LEAST urgent state in the inbox. Postgres sorts nulls
// first on ASC, so the backend says `nulls_last` explicitly, and any client sort
// that forgets to (or a 999/Infinity sentinel standing in for the null) heads the
// buyer's screen with the items they should care least about. `items` is
// therefore rendered exactly as fetched; reorder.ts::sortForServerOrder exists
// for the one case this screen does not have, re-deriving after a local edit.
//
// WHAT MAKES THIS SCREEN TRUSTWORTHY RATHER THAN MAGIC
// Every card carries the engine's full working — see ReorderSuggestionCard — and
// this page carries the three policy figures that feed it. A buyer who disagrees
// with a suggested quantity is usually disagreeing with the review period or the
// safety buffer, and those are inputs to every number here, so they are printed
// rather than buried in a settings screen nobody opens.
//
// THREE THINGS THE ACTIONS HAVE TO SAY OUT LOUD
//
//   1. "Create draft PO(s)" can create one order or five: the backend groups by
//      (supplier, destination), which is what a purchase order IS. The count and
//      the groups are shown BEFORE the call, along with every selected row that
//      cannot become a line because it has no supplier.
//   2. Applying a suggested reorder point writes the same field
//      `stockFormat.stockSeverity` reads, so items with no reorder point today
//      can start showing as low on the style catalogue the instant it lands. The
//      confirmation says so, and the inbox is refetched afterwards.
//   3. Regenerating supersedes the live suggestions but leaves DISMISSED ones
//      alone — which is the only thing that makes a dismissal mean anything.
//
// Reading is open to every role; dismiss, create-PO, apply and regenerate are
// admin-only, and the reason is stated here rather than delivered as a 403 —
// Session 7's precedent in StockCountList.tsx.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography
} from '@mui/material';
import { IconRefresh, IconShoppingCart } from '@tabler/icons-react';
import { SnackbarKey, useSnackbar } from 'notistack';

import MainCard from 'ui-component/cards/MainCard';
import AllyviaChip from 'ui-component/common/AllyviaChip';
import AllyviaEmpty from 'ui-component/common/AllyviaEmpty';
import AllyviaStats from 'ui-component/common/AllyviaStats';

import { useSelector } from 'store';
import { selectEffectiveRoleType } from 'store/selectors/effectiveRole';

import { Supplier, listSuppliers } from 'api/inventoryPurchasing.api';
import {
  answerReorderAsk,
  applySuggestedReorderPoints,
  createPurchaseOrdersFromSuggestions,
  dismissReorderSuggestions,
  getReorderAsk,
  getReorderGateSummary,
  listReorderSuggestions,
  regenerateReorderSuggestions
} from 'api/inventoryReorder.api';
import { Location, listLocations } from 'api/inventoryStock.api';

import { parseApiError, statusOf } from './apiErrors';
import ReorderAskSection from './ReorderAskSection';
import ReorderHeldSections from './ReorderHeldSections';
import ReorderSuggestionCard from './ReorderSuggestionCard';
import {
  ANSWER_UNDO_MS,
  AskChoice,
  AskStyle,
  GateSummary,
  PendingAnswer,
  UNDO_LABEL,
  answerFailedNotice,
  answerPayload,
  answerSavedNotice,
  answerToast,
  gateLoadProblem,
  gateQuery,
  gateSectionsShown,
  gateSentence,
  readAskStyles,
  readGateSummary,
  readGateVerdict,
  reorderEmptyState,
  visibleAskStyles,
  withAnswer,
  withoutAnswer
} from './reorderGate';
import {
  APPLY_REORDER_POINT_NOTE,
  CreatedPurchaseOrder,
  DISMISSAL_REASON_MAX_LENGTH,
  NON_ADMIN_REORDER_NOTICE,
  REGENERATE_NOTE,
  REORDER_STATUSES,
  ReorderInbox as InboxData,
  ReorderSuggestion,
  applyReorderPointPayload,
  createPoPayload,
  describeCreatedOrders,
  describeDismissal,
  describePolicy,
  dismissPayload,
  normalizeReorderResponse,
  previewPurchaseOrders,
  purchaseOrderRoute,
  readCreatedPurchaseOrders,
  readStatusParams,
  REORDER_FOCUS_PARAM,
  heldLine,
  reorderListQuery,
  reorderStatusColor,
  reorderStatusLabel,
  reorderUrgency,
  validateSelection
} from './reorder';
import { heldNote as heldNoteFor } from 'views/settings/oneOffSettings';
import { useQueryClient } from '@tanstack/react-query';
import { inboxRecurringLine, joinNotes, recurringError, stopReorderingDone, stopReorderingPayload } from './recurring';
import { setRecurring } from 'api/inventoryRecurring.api';
import { RECURRING_QUERY_KEY, useRecurringSummary } from './useRecurringSummary';
import { formatQuantity } from './stockFormat';
import { isAdminOrAbove } from 'utils/role';

const EMPTY_INBOX: InboxData = { items: [], totalUnitsSuggested: null, policy: null };

type DialogState =
  | { kind: 'dismiss'; rows: ReorderSuggestion[] }
  | { kind: 'create-po'; rows: ReorderSuggestion[] }
  | { kind: 'apply'; rows: ReorderSuggestion[] }
  | { kind: 'regenerate' };

export interface ReorderInboxProps {
  /**
   * Mounted inside the Inventory workspace's Today tab (I2): no card title row
   * and no headline tiles (the tab's own strip says most of it); the refresh and
   * regenerate controls, the policy block, the filters, the list and every
   * dialog stay exactly as on the full page.
   */
  embedded?: boolean;
  /** After a dismissal, a draft, an applied reorder point or a regenerate: the list has moved (Today re-bands on it). */
  onChanged?: () => void;
}

export default function ReorderInbox({ embedded = false, onChanged }: ReorderInboxProps = {}) {
  const navigate = useNavigate();

  // The backend gate is `Role.is_admin`, a rank check (admin or owner).
  // Lower-cased because lib/session.ts stores a capitalised 'Member' while the API
  // sends lower case, and a casing mismatch would offer buttons that answer 403.
  const roleType = useSelector(selectEffectiveRoleType);
  const isAdmin = isAdminOrAbove(roleType);

  const [inbox, setInbox] = useState<InboxData>(EMPTY_INBOX);
  const [locations, setLocations] = useState<Location[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [searchParams] = useSearchParams();
  // `?status=` seeds the status filter (Today's "Dismissed this week · show"
  // link), on mount AND when the URL's statuses change: embedded, the inbox is
  // already mounted (collapsed) when that link is clicked.
  const urlStatuses = readStatusParams(searchParams).join(',');
  const [statuses, setStatuses] = useState<string[]>(() => (urlStatuses ? urlStatuses.split(',') : []));
  useEffect(() => {
    if (urlStatuses) setStatuses(urlStatuses.split(','));
  }, [urlStatuses]);
  // Deep links from the stockout strip and from a dashboard restock
  // recommendation carry these. The suggestion is MARKED, not filtered to — a
  // suggestion is only urgent relative to the ones above it, so lifting it out
  // of the queue would hide the very context that makes it urgent.
  const focusedId = searchParams.get(REORDER_FOCUS_PARAM) ?? '';
  const [locationFilter, setLocationFilter] = useState(searchParams.get('location_id') ?? '');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [dismissReason, setDismissReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedPurchaseOrder[]>([]);

  // ---- the reorder gate (Fix 1): what the list holds back, and her answers ----
  const { enqueueSnackbar, closeSnackbar } = useSnackbar();
  const [gateSummary, setGateSummary] = useState<GateSummary | null>(null);
  const [askStyles, setAskStyles] = useState<AskStyle[]>([]);
  const [gateLoading, setGateLoading] = useState(false);
  const [gateProblem, setGateProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAnswer[]>([]);
  const [heldRefresh, setHeldRefresh] = useState(0);
  // An answer waits ANSWER_UNDO_MS before it is sent (the server has no "un-answer"); these hold its timer and
  // toast, and `pendingRef` lets the unmount cleanup send whatever is still waiting.
  const answerTimers = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; toast: SnackbarKey }>());
  const pendingRef = useRef<PendingAnswer[]>([]);
  pendingRef.current = pending;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // A query STRING, not a params object: `status` is repeatable and read with
      // getlist, so axios would serialise an array as `status[]=` and the filter
      // would silently stop applying. The builder also drops a non-uuid location
      // or supplier, which the list view answers with an uncaught HTML 500.
      const body = await listReorderSuggestions(reorderListQuery({ statuses, locationId: locationFilter, supplierId: supplierFilter }));
      const next = normalizeReorderResponse(body);
      setInbox(next);
      // Prune a selection whose rows are gone. Sending a stale id would act on
      // fewer suggestions than were ticked and report success anyway.
      const live = new Set(next.items.map((item) => item.id));
      setSelectedIds((current) => current.filter((id) => live.has(id)));
      setError(null);
    } catch (err) {
      setError(parseApiError(err).summary);
    } finally {
      setLoading(false);
    }
  }, [statuses, locationFilter, supplierFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const gateView = gateSectionsShown({ isAdmin, statuses, supplierId: supplierFilter });

  const loadGate = useCallback(async () => {
    if (!gateView.shown) return;
    setGateLoading(true);
    try {
      const query = gateQuery(locationFilter);
      const [summaryBody, askBody] = await Promise.all([getReorderGateSummary(query), getReorderAsk(query)]);
      setGateSummary(readGateSummary(summaryBody));
      setAskStyles(readAskStyles(askBody));
      setGateProblem(null);
    } catch (err) {
      setGateSummary(null);
      setAskStyles([]);
      setGateProblem(gateLoadProblem(statusOf(err), parseApiError(err).summary));
    } finally {
      setGateLoading(false);
    }
  }, [gateView.shown, locationFilter]);

  useEffect(() => {
    loadGate();
  }, [loadGate]);

  // Recurring items R6 with the gate (Amendment F): the ask list and the review list show the same styles, and an
  // answer in either takes the style off both. A tick saved anywhere refreshes the shared summary; when it does,
  // the ask list is read again. The first summary is skipped: loadGate already ran on mount.
  const queryClient = useQueryClient();
  const recurringSummary = useRecurringSummary();
  const recurringSeen = useRef<number | null>(null);
  useEffect(() => {
    const at = recurringSummary.dataUpdatedAt;
    if (!at) return;
    if (recurringSeen.current !== null && recurringSeen.current !== at) loadGate();
    recurringSeen.current = at;
  }, [recurringSummary.dataUpdatedAt, loadGate]);

  /** Send one answer now. The row stays off the list until the refetch has the server's word on it. */
  const commitAnswer = useCallback(
    async (answer: PendingAnswer) => {
      const entry = answerTimers.current.get(answer.productId);
      if (entry) {
        clearTimeout(entry.timer);
        closeSnackbar(entry.toast);
        answerTimers.current.delete(answer.productId);
      }
      try {
        const body = await answerReorderAsk({ product_id: answer.productId, choice: answer.choice });
        setNotice(answerSavedNotice(answer, body));
        setCreated([]);
        await Promise.all([load(), loadGate()]);
        setHeldRefresh((n) => n + 1);
        // An answer can change the style's tick, so the review list and every flag read it again.
        void queryClient.invalidateQueries({ queryKey: RECURRING_QUERY_KEY });
        onChanged?.();
      } catch (err) {
        enqueueSnackbar(answerFailedNotice(answer, parseApiError(err).summary), { variant: 'error' });
      } finally {
        setPending((current) => withoutAnswer(current, answer.productId));
      }
    },
    [closeSnackbar, enqueueSnackbar, load, loadGate, onChanged, queryClient]
  );

  // Recurring items R7: "Stop reordering" on a slow row unticks its item (the style, when it has one). With the gate
  // on the row is a held slow-repeat row and the untick hides it at once; with the gate off it is a live suggestion
  // that the next run retires. Both lists, the held piles and the shared recurring summary are read again.
  const stopReordering = useCallback(
    async (row: ReorderSuggestion) => {
      const payload = stopReorderingPayload(row);
      if (!payload) return;
      setBusy(true);
      setActionError(null);
      try {
        await setRecurring(payload);
        setNotice(stopReorderingDone(row.name, row.status === 'held'));
        setCreated([]);
        await Promise.all([load(), loadGate()]);
        setHeldRefresh((n) => n + 1);
        void queryClient.invalidateQueries({ queryKey: RECURRING_QUERY_KEY });
        onChanged?.();
      } catch (err) {
        setActionError(recurringError(err));
      } finally {
        setBusy(false);
      }
    },
    [load, loadGate, onChanged, queryClient]
  );

  // The timer calls the LATEST commitAnswer, so a store change inside the Undo window reloads the store on screen.
  const commitRef = useRef(commitAnswer);
  commitRef.current = commitAnswer;

  const undoAnswer = useCallback(
    (productId: string) => {
      const entry = answerTimers.current.get(productId);
      if (!entry) return;
      clearTimeout(entry.timer);
      closeSnackbar(entry.toast);
      answerTimers.current.delete(productId);
      setPending((current) => withoutAnswer(current, productId));
    },
    [closeSnackbar]
  );

  const answerStyle = (style: AskStyle, choice: AskChoice) => {
    const payload = answerPayload(style, choice);
    if (!payload) return;
    const next = withAnswer(pending, askStyles, payload.product_id, choice);
    const given = next.find((p) => p.productId === payload.product_id);
    if (!given) return;
    // Answering the same style again replaces the earlier answer and its timer.
    const earlier = answerTimers.current.get(payload.product_id);
    if (earlier) {
      clearTimeout(earlier.timer);
      closeSnackbar(earlier.toast);
    }
    const toast = enqueueSnackbar(answerToast(given), {
      variant: 'info',
      autoHideDuration: ANSWER_UNDO_MS,
      action: () => (
        <Button size="small" color="inherit" onClick={() => undoAnswer(payload.product_id)}>
          {UNDO_LABEL}
        </Button>
      )
    });
    const timer = setTimeout(() => commitRef.current(given), ANSWER_UNDO_MS);
    answerTimers.current.set(payload.product_id, { timer, toast });
    setPending(next);
  };

  // Leaving the page is not an undo: an answer still in its window is sent at once (one already sent is not).
  useEffect(() => {
    const timers = answerTimers.current;
    return () => {
      const waiting = pendingRef.current.filter((answer) => timers.has(answer.productId));
      timers.forEach(({ timer }) => clearTimeout(timer));
      timers.clear();
      waiting.forEach((answer) => {
        answerReorderAsk({ product_id: answer.productId, choice: answer.choice }).catch(() => undefined);
      });
    };
  }, []);

  const shownAskStyles = useMemo(() => visibleAskStyles(askStyles, pending), [askStyles, pending]);

  useEffect(() => {
    if (!focusedId || loading) return;
    // Only after the list has rendered, and only if the row survived the
    // filters — a link to a suggestion that has since been ordered or
    // superseded should leave the page where it is rather than jumping nowhere.
    const node = document.getElementById(`reorder-suggestion-${focusedId}`);
    node?.scrollIntoView({ block: 'center' });
  }, [focusedId, loading, inbox]);

  // The filter options are company-wide and do not move with the list.
  useEffect(() => {
    let cancelled = false;
    Promise.all([listLocations(), listSuppliers()])
      .then(([locationRows, supplierRows]) => {
        if (cancelled) return;
        setLocations(locationRows);
        setSuppliers(supplierRows);
      })
      .catch(() => {
        // A failed lookup costs the filters, not the inbox — leave them empty
        // rather than blocking the page on a dropdown.
        if (!cancelled) {
          setLocations([]);
          setSuppliers([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Selection follows the SERVER's order, because the preview and the dialogs
  // list rows in the order the buyer read them.
  const selectedRows = useMemo(() => inbox.items.filter((item) => selectedIds.includes(item.id)), [inbox.items, selectedIds]);

  // Composed from reorder.ts's urgency reading rather than re-deriving a
  // threshold here: `critical` is "inside the restock time, or already overdue".
  const criticalCount = useMemo(
    () => inbox.items.filter((item) => reorderUrgency(item.days_until_stockout, item.lead_time_days).level === 'critical').length,
    [inbox.items]
  );

  const policyReadings = describePolicy(inbox.policy);
  const preview = useMemo(() => previewPurchaseOrders(selectedRows), [selectedRows]);
  // The dialog previews the rows it was OPENED with, not whatever is selected
  // now, so the sentence a buyer confirms is the one they were shown.
  const dialogPreview = useMemo(() => (dialog?.kind === 'create-po' ? previewPurchaseOrders(dialog.rows) : preview), [dialog, preview]);
  const filtered = statuses.length > 0 || locationFilter !== '' || supplierFilter !== '';
  const heldNote = joinNotes(
    heldNoteFor(heldLine(inbox.held), inbox.held?.oneOffs),
    inboxRecurringLine(inbox.held, recurringSummary.data ?? null)
  );
  const emptyState = reorderEmptyState({
    filtered,
    summary: gateView.shown && !gateLoading ? gateSummary : null,
    askStyles: shownAskStyles.length
  });

  const toggleSelected = (id: string) =>
    setSelectedIds((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));

  const toggleStatus = (status: string) =>
    setStatuses((current) => (current.includes(status) ? current.filter((entry) => entry !== status) : [...current, status]));

  const openDialog = (next: DialogState) => {
    setActionError(null);
    setDismissReason('');
    setDialog(next);
  };

  const closeDialog = () => {
    if (busy) return;
    setDialog(null);
    setActionError(null);
  };

  /** Every action shares this shell: validate, call, explain, refetch. */
  const runAction = async (rows: ReorderSuggestion[], run: (ids: string[]) => Promise<void>) => {
    const check = validateSelection(rows.map((row) => row.id));
    if (!check.valid) {
      setActionError(check.error ?? 'That selection cannot be used.');
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      await run(check.ids);
    } catch (err) {
      setActionError(parseApiError(err).summary);
    } finally {
      setBusy(false);
    }
  };

  const submitDismiss = (rows: ReorderSuggestion[]) =>
    runAction(rows, async (ids) => {
      const payload = dismissPayload(ids, dismissReason);
      if (!payload) return;
      await dismissReorderSuggestions(payload);
      setNotice(`${ids.length} ${ids.length === 1 ? 'suggestion' : 'suggestions'} dismissed. ${describeDismissal(inbox.policy)}`);
      setCreated([]);
      setSelectedIds([]);
      setDialog(null);
      await load();
      onChanged?.();
    });

  const submitCreatePo = (rows: ReorderSuggestion[]) =>
    runAction(rows, async (ids) => {
      const payload = createPoPayload(ids);
      if (!payload) return;
      const orders = readCreatedPurchaseOrders(await createPurchaseOrdersFromSuggestions(payload));
      setDialog(null);
      setSelectedIds([]);
      // One order is the common case, and the buyer's next act is to price and
      // submit it — so go straight into the editor. `route` falls back to the PO
      // list when the response carried no usable id, which is a worse deep link
      // and a much better failure than an editor that fetches nothing.
      if (orders.length === 1) {
        onChanged?.();
        navigate(orders[0].route);
        return;
      }
      // Several orders, or none: staying put is the only honest option — one
      // deep link would hide the others, and there is nothing to link to when
      // the endpoint answered 200 with an empty list.
      setCreated(orders);
      setNotice(describeCreatedOrders(orders));
      await load();
      onChanged?.();
    });

  const submitApply = (rows: ReorderSuggestion[]) =>
    runAction(rows, async (ids) => {
      const payload = applyReorderPointPayload(ids);
      if (!payload) return;
      await applySuggestedReorderPoints(payload);
      setNotice(`Reorder point applied to ${ids.length} ${ids.length === 1 ? 'item' : 'items'}. ${APPLY_REORDER_POINT_NOTE}`);
      setCreated([]);
      setSelectedIds([]);
      setDialog(null);
      // Refetched because the suggestions now describe items whose threshold has
      // moved: `current_reorder_point` on every affected card is stale.
      await load();
      onChanged?.();
    });

  const submitRegenerate = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await regenerateReorderSuggestions();
      setSelectedIds([]);
      setCreated([]);
      setNotice(`Suggestions regenerated. ${REGENERATE_NOTE}`);
      setDialog(null);
      await Promise.all([load(), loadGate()]);
      setHeldRefresh((n) => n + 1);
      onChanged?.();
    } catch (err) {
      setActionError(parseApiError(err).summary);
    } finally {
      setBusy(false);
    }
  };

  const controls = (
    <Stack direction="row" spacing={1} alignItems="center">
      {loading && <CircularProgress size={18} />}
      <Tooltip title="Reload the inbox">
        <IconButton
          size="small"
          onClick={() => {
            load();
            loadGate();
            setHeldRefresh((n) => n + 1);
          }}
        >
          <IconRefresh size={18} />
        </IconButton>
      </Tooltip>
      <Tooltip title={isAdmin ? REGENERATE_NOTE : NON_ADMIN_REORDER_NOTICE}>
        <span>
          <Button size="small" variant="outlined" disabled={!isAdmin || busy} onClick={() => openDialog({ kind: 'regenerate' })}>
            Regenerate now
          </Button>
        </span>
      </Tooltip>
    </Stack>
  );

  const body = (
    <Stack spacing={2}>
      {embedded && <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>{controls}</Box>}
      {!isAdmin && <Alert severity="info">{NON_ADMIN_REORDER_NOTICE}</Alert>}

      {/* ---- the headline figures (the Today tab's strip carries these when embedded) ---- */}
      {!embedded && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
          <Box sx={{ flex: '1 1 220px', minWidth: 220 }}>
            <AllyviaStats title="Suggestions shown" value={formatQuantity(inbox.items.length)} loading={loading} />
          </Box>
          <Box sx={{ flex: '1 1 220px', minWidth: 220 }}>
            <AllyviaStats
              title="Units suggested"
              // An em dash when the envelope did not carry the total. A 0 there
              // would read as "there is nothing to buy", which is a different
              // and much calmer claim than "we were not told".
              value={formatQuantity(inbox.totalUnitsSuggested)}
              loading={loading}
              chip={
                <AllyviaChip
                  size="small"
                  variant="outlined"
                  label="server total"
                  tooltipTitle="The endpoint's own total for the suggestions matching these filters — not a company-wide figure."
                />
              }
            />
          </Box>
          <Box sx={{ flex: '1 1 220px', minWidth: 220 }}>
            <AllyviaStats
              title="Cannot wait"
              value={formatQuantity(criticalCount)}
              theme={criticalCount > 0 ? 'alert' : 'default'}
              loading={loading}
              chip={
                <AllyviaChip
                  size="small"
                  variant="outlined"
                  label="within lead time"
                  tooltipTitle="Rows whose forecast stockout falls inside the restock time, or has already passed. An order placed today arrives too late."
                />
              }
            />
          </Box>
        </Box>
      )}

      {/* ---- the policy behind every number above ---- */}
      <Paper variant="outlined" sx={{ p: 1.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          Buying policy
        </Typography>
        <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
          {policyReadings.map((reading) => (
            <Tooltip key={reading.key} title={reading.detail}>
              <Box>
                <Typography variant="caption" color="text.secondary" display="block">
                  {reading.label}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }} color={reading.known ? 'text.primary' : 'text.secondary'}>
                  {reading.value}
                </Typography>
              </Box>
            </Tooltip>
          ))}
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          The review period and safety buffer are two of the three spans in every horizon on this page, so they are inputs to every quantity
          below. {describeDismissal(inbox.policy)}
        </Typography>
      </Paper>

      {/* ---- filters ---- */}
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
        {REORDER_STATUSES.map((status) => (
          <Chip
            key={status}
            size="small"
            label={reorderStatusLabel(status)}
            color={statuses.includes(status) ? reorderStatusColor(status) : 'default'}
            variant={statuses.includes(status) ? 'filled' : 'outlined'}
            onClick={() => toggleStatus(status)}
          />
        ))}
        <TextField
          select
          size="small"
          label="Location"
          value={locationFilter}
          onChange={(event) => setLocationFilter(event.target.value)}
          sx={{ minWidth: 180 }}
        >
          <MenuItem value="">All locations</MenuItem>
          {locations.map((location) => (
            <MenuItem key={location.id} value={location.id}>
              {location.name}
              {location.is_default ? ' (default)' : ''}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="Vendor"
          value={supplierFilter}
          onChange={(event) => setSupplierFilter(event.target.value)}
          sx={{ minWidth: 200 }}
        >
          <MenuItem value="">All vendors</MenuItem>
          {suppliers.map((supplier) => (
            <MenuItem key={supplier.id} value={supplier.id}>
              {supplier.name}
            </MenuItem>
          ))}
        </TextField>
        <Box flexGrow={1} />
        {filtered && (
          <Button
            size="small"
            onClick={() => {
              setStatuses([]);
              setLocationFilter('');
              setSupplierFilter('');
            }}
          >
            Clear filters
          </Button>
        )}
      </Stack>
      {statuses.length === 0 && (
        <Typography variant="caption" color="text.secondary">
          With no status selected the backend shows live suggestions only — dismissed, ordered and superseded rows are hidden until you ask
          for them.
        </Typography>
      )}

      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)}>
          {notice}
          {created.length > 0 && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              {created.map((order, index) => (
                <Button key={`${order.id ?? 'no-id'}-${index}`} size="small" variant="outlined" onClick={() => navigate(order.route)}>
                  {order.reference}
                  {order.supplierName ? ` · ${order.supplierName}` : ''}
                </Button>
              ))}
            </Stack>
          )}
        </Alert>
      )}

      {/* ---- what a bulk action would do, before it is clicked ---- */}
      {selectedIds.length > 0 && (
        <Paper variant="outlined" sx={{ p: 1.5 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography variant="subtitle2">
                {selectedIds.length} {selectedIds.length === 1 ? 'suggestion' : 'suggestions'} selected
              </Typography>
              {/* The count of ORDERS, not of rows, and it is the preview's —
                      the backend groups by (supplier, destination), so five
                      ticked rows can be one order or five. No unit total is
                      summed here: the orderable rows, the supplier-less ones and
                      the already-closed ones are three different populations,
                      and one figure covering all three would be a number nobody
                      could act on. */}
              <Typography variant="caption" color="text.secondary">
                {preview.summary}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button size="small" onClick={() => setSelectedIds([])} disabled={busy}>
                Clear
              </Button>
              <Tooltip title={isAdmin ? 'Dismiss with a reason' : NON_ADMIN_REORDER_NOTICE}>
                <span>
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={!isAdmin || busy}
                    onClick={() => openDialog({ kind: 'dismiss', rows: selectedRows })}
                  >
                    Dismiss…
                  </Button>
                </span>
              </Tooltip>
              <Tooltip title={isAdmin ? APPLY_REORDER_POINT_NOTE : NON_ADMIN_REORDER_NOTICE}>
                <span>
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={!isAdmin || busy}
                    onClick={() => openDialog({ kind: 'apply', rows: selectedRows })}
                  >
                    Apply reorder points
                  </Button>
                </span>
              </Tooltip>
              <Tooltip title={isAdmin ? preview.summary : NON_ADMIN_REORDER_NOTICE}>
                <span>
                  <Button
                    size="small"
                    variant="contained"
                    startIcon={<IconShoppingCart size={16} />}
                    disabled={!isAdmin || busy || preview.orderCount === 0}
                    onClick={() => openDialog({ kind: 'create-po', rows: selectedRows })}
                  >
                    Create {preview.orderCount} draft {preview.orderCount === 1 ? 'PO' : 'POs'}
                  </Button>
                </span>
              </Tooltip>
            </Stack>
          </Stack>
        </Paper>
      )}

      {/* ---- the list, in the server's order ---- */}
      <AllyviaEmpty
        isLoading={loading}
        // An error means we have no data, not that there is nothing to buy —
        // the Alert above is the only claim made in that case.
        isEmpty={!loading && !error && inbox.items.length === 0}
        type="list"
        skeletonType="list"
        items={3}
        height="auto"
        title={emptyState.title}
        description={emptyState.description}
      >
        <Stack spacing={1.5}>
          {inbox.items.map((suggestion) => (
            <ReorderSuggestionCard
              key={suggestion.id}
              suggestion={suggestion}
              selected={selectedIds.includes(suggestion.id)}
              selectable={isAdmin && !busy}
              disabledReason={NON_ADMIN_REORDER_NOTICE}
              onToggle={toggleSelected}
              onApplyReorderPoint={(row) => openDialog({ kind: 'apply', rows: [row] })}
              onDismiss={(row) => openDialog({ kind: 'dismiss', rows: [row] })}
              focused={suggestion.id === focusedId}
              gateSentence={gateSentence(readGateVerdict(suggestion.gate))}
              onStopReordering={stopReordering}
              onOpenPurchaseOrder={(row) => navigate(purchaseOrderRoute(row.purchase_order_id))}
            />
          ))}
        </Stack>
      </AllyviaEmpty>
      {/* Owner trust T8: what her own rules keep off this list, said once, quietly. */}
      {!loading && !error && heldNote ? (
        <Typography variant="caption" color="text.secondary" data-testid="reorder-held-line">
          {heldNote}
        </Typography>
      ) : null}
      {/* ---- the reorder gate (Fix 1): what the list holds back, in the prompt's order ---- */}
      {gateView.note && (
        <Typography variant="caption" color="text.secondary">
          {gateView.note}
        </Typography>
      )}
      {gateView.shown && gateProblem && <Alert severity="warning">{gateProblem}</Alert>}
      {gateView.shown && gateSummary?.on && (
        <>
          <ReorderAskSection styles={shownAskStyles} loading={gateLoading} problem={null} onAnswer={answerStyle} />
          <ReorderHeldSections
            summary={gateSummary}
            locationId={locationFilter}
            refreshKey={heldRefresh}
            onStopReordering={stopReordering}
            stopDisabledReason={!isAdmin ? NON_ADMIN_REORDER_NOTICE : busy ? 'Saving' : null}
          />
        </>
      )}
    </Stack>
  );

  return (
    <Stack spacing={2}>
      {embedded ? (
        body
      ) : (
        <MainCard title="Reorder inbox" secondary={controls}>
          {body}
        </MainCard>
      )}

      {/* ---- dismiss ---- */}
      <Dialog open={dialog?.kind === 'dismiss'} onClose={closeDialog} maxWidth="sm" fullWidth>
        <DialogTitle>Dismiss {dialog?.kind === 'dismiss' ? dialog.rows.length : 0} suggestion(s)</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="info" icon={false}>
              {describeDismissal(inbox.policy)}
            </Alert>
            <Stack spacing={0.5}>
              {(dialog?.kind === 'dismiss' ? dialog.rows : []).map((row) => (
                <Typography key={row.id} variant="body2">
                  {row.name} · {row.location_name} · {formatQuantity(row.suggested_qty)} units
                </Typography>
              ))}
            </Stack>
            <TextField
              label="Reason"
              value={dismissReason}
              onChange={(event) => setDismissReason(event.target.value)}
              // Bound to the field so the payload builder's cap never has to fire;
              // beyond 255 the serializer answers 400 and the action is lost.
              slotProps={{ htmlInput: { maxLength: DISMISSAL_REASON_MAX_LENGTH } }}
              helperText={`Optional, but the next person reading this inbox has only what you write here. ${dismissReason.length}/${DISMISSAL_REASON_MAX_LENGTH}`}
              multiline
              minRows={2}
            />
            {actionError && <Alert severity="error">{actionError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={busy || !isAdmin}
            onClick={() => submitDismiss(dialog?.kind === 'dismiss' ? dialog.rows : [])}
          >
            {busy ? 'Dismissing…' : 'Dismiss'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ---- create draft purchase orders ---- */}
      <Dialog open={dialog?.kind === 'create-po'} onClose={closeDialog} maxWidth="sm" fullWidth>
        <DialogTitle>Create draft purchase orders</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="info" icon={false}>
              <AlertTitle>{dialogPreview.summary}</AlertTitle>
              One purchase order per vendor and destination — that is what a purchase order is. They are created as drafts, so nothing
              reaches a vendor until one is submitted.
            </Alert>

            {dialogPreview.groups.map((group) => (
              <Paper key={group.key} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="subtitle2" sx={{ flexGrow: 1 }}>
                    {group.supplierName} → {group.locationName}
                  </Typography>
                  <AllyviaChip
                    size="small"
                    variant="outlined"
                    color={group.canOrder ? 'success' : 'warning'}
                    label={group.canOrder ? `${formatQuantity(group.totalUnits)} units` : 'Cannot be ordered'}
                  />
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {group.suggestions.map((row) => row.name).join(', ')}
                </Typography>
                {group.note && (
                  <Typography variant="caption" color="warning.dark" display="block" sx={{ mt: 0.5 }}>
                    {group.note}
                  </Typography>
                )}
              </Paper>
            ))}

            {/* Named, not silently dropped: a shorter order than the buyer ticked
                is the failure this list exists to prevent. */}
            {dialogPreview.skipped.length > 0 && (
              <Alert severity="warning">
                <AlertTitle>
                  {dialogPreview.skipped.length} {dialogPreview.skipped.length === 1 ? 'suggestion' : 'suggestions'} will be left out
                </AlertTitle>
                <Stack spacing={0.5}>
                  {dialogPreview.skipped.map((skip) => (
                    <Typography key={skip.suggestionId} variant="caption">
                      <strong>{skip.name}</strong> — {skip.detail}
                    </Typography>
                  ))}
                </Stack>
              </Alert>
            )}

            {actionError && <Alert severity="error">{actionError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={busy || !isAdmin || dialogPreview.orderCount === 0}
            onClick={() => submitCreatePo(dialog?.kind === 'create-po' ? dialog.rows : [])}
          >
            {busy ? 'Creating…' : `Create ${dialogPreview.orderCount} draft ${dialogPreview.orderCount === 1 ? 'order' : 'orders'}`}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ---- apply suggested reorder points ---- */}
      <Dialog open={dialog?.kind === 'apply'} onClose={closeDialog} maxWidth="sm" fullWidth>
        <DialogTitle>Apply suggested reorder points</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="warning" icon={false}>
              {APPLY_REORDER_POINT_NOTE}
            </Alert>
            <Divider />
            <Stack spacing={0.5}>
              {(dialog?.kind === 'apply' ? dialog.rows : []).map((row) => (
                <Typography key={row.id} variant="body2">
                  {row.name} · {formatQuantity(row.current_reorder_point ?? null)} → {formatQuantity(row.suggested_reorder_point ?? null)}
                </Typography>
              ))}
            </Stack>
            {actionError && <Alert severity="error">{actionError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={busy}>
            Cancel
          </Button>
          <Button variant="contained" disabled={busy || !isAdmin} onClick={() => submitApply(dialog?.kind === 'apply' ? dialog.rows : [])}>
            {busy ? 'Applying…' : 'Apply'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ---- regenerate ---- */}
      <Dialog open={dialog?.kind === 'regenerate'} onClose={closeDialog} maxWidth="sm" fullWidth>
        <DialogTitle>Regenerate suggestions</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="info" icon={false}>
              {REGENERATE_NOTE}
            </Alert>
            {actionError && <Alert severity="error">{actionError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog} disabled={busy}>
            Cancel
          </Button>
          <Button variant="contained" disabled={busy || !isAdmin} onClick={submitRegenerate}>
            {busy ? 'Regenerating…' : 'Regenerate'}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
