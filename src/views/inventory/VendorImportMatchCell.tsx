// views/inventory/VendorImportMatchCell.tsx
//
// The "Match" cell of one row in the vendor file preview. A row that matched
// nothing by barcode, SKU or an earlier link shows the server's top suggestion
// (name, SKU, cost, score) with Accept / Not this one, the other suggestions on
// request, a search for any other item, and Skip. Nothing is linked until the
// owner presses Accept: each press is a PATCH that returns a fresh plan.
// On an order recorded as already delivered the row also says what becomes of it
// if it is left unmatched (kept on the order only, a new item, or skipped): the
// server's `outcome`, never a guess from the file type. Words live in vendorImport.ts.

import { useEffect, useRef, useState } from 'react';
import { Box, Button, Chip, CircularProgress, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';

import { getInventoryItemsPage, type LegacyInventoryItem } from 'api/inventory.api';
import { DEFAULT_ITEMS_QUERY } from 'api/inventoryPaging';

import { formatMoney } from './purchasing';
import {
  OUTCOME_OPTIONS,
  describeConflict,
  describeSuggestion,
  outcomeChoices,
  outcomePatch,
  rejectFlags,
  rowState,
  unmatchedChoice,
  unmatchedOutcome,
  type UnmatchedChoice,
  type VendorPlanRow,
  type VendorRowFlags,
  type VendorSuggestion
} from './vendorImport';

interface Props {
  row: VendorPlanRow;
  busy: boolean;
  companyId: string | null;
  onChange: (flags: VendorRowFlags) => void;
}

const SEARCH_DELAY_MS = 300;

const itemLine = (name: string, sku: string | null, cost: string | null): string =>
  [name, sku ? `SKU ${sku}` : null, cost ? `cost ${formatMoney(cost)}` : null].filter(Boolean).join(' · ');

function ItemSearch({ companyId, busy, onPick }: { companyId: string | null; busy: boolean; onPick: (id: number) => void }) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<LegacyInventoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const query = text.trim();
    controller.current?.abort();
    if (!companyId || query.length < 2) {
      setResults([]);
      setLoading(false);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      const current = new AbortController();
      controller.current = current;
      setLoading(true);
      setFailed(false);
      getInventoryItemsPage(companyId, { ...DEFAULT_ITEMS_QUERY, pageSize: 8, search: query, includeHidden: true }, current.signal)
        .then((page) => setResults(page.items ?? []))
        .catch(() => {
          if (!current.signal.aborted) setFailed(true);
        })
        .finally(() => {
          if (!current.signal.aborted) setLoading(false);
        });
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, companyId]);

  useEffect(() => () => controller.current?.abort(), []);

  return (
    <Stack spacing={0.5} sx={{ mt: 0.5 }}>
      <TextField
        size="small"
        autoFocus
        placeholder="Search your items by name or SKU"
        value={text}
        onChange={(event) => setText(event.target.value)}
        InputProps={{ endAdornment: loading ? <CircularProgress size={16} /> : undefined }}
      />
      {failed && (
        <Typography variant="caption" color="error">
          The search failed. Try again.
        </Typography>
      )}
      {results.map((item) => (
        <Stack key={item.id} direction="row" spacing={1} alignItems="center">
          <Typography variant="caption" sx={{ flex: 1 }}>
            {itemLine(item.name, item.sku, item.cost_price)}
          </Typography>
          <Button size="small" disabled={busy} onClick={() => onPick(item.id)}>
            Link
          </Button>
        </Stack>
      ))}
      {!loading && !failed && text.trim().length >= 2 && results.length === 0 && (
        <Typography variant="caption" color="text.secondary">
          No item answers to that.
        </Typography>
      )}
    </Stack>
  );
}

function SuggestionLine({
  suggestion,
  busy,
  onAccept,
  onReject
}: {
  suggestion: VendorSuggestion;
  busy: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  const conflict = describeConflict(suggestion);
  return (
    <Stack spacing={0.25}>
      <Typography variant="body2">{itemLine(suggestion.name, suggestion.sku, suggestion.cost)}</Typography>
      <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap">
        <Typography variant="caption" color="text.secondary">
          {describeSuggestion(suggestion)}
        </Typography>
        {suggestion.hidden && <Chip size="small" label="Hidden" variant="outlined" />}
      </Stack>
      {conflict && (
        <Typography variant="caption" color="warning.main">
          {conflict}
        </Typography>
      )}
      <Stack direction="row" spacing={1}>
        <Button size="small" variant="outlined" disabled={busy} onClick={onAccept}>
          Accept
        </Button>
        <Button size="small" disabled={busy} onClick={onReject}>
          Not this one
        </Button>
      </Stack>
    </Stack>
  );
}

/**
 * The three-way choice for rows that matched nothing, with one sentence under it saying what the choice in force
 * does. `suggested` is the server's default. Used by one row here and by a whole style block.
 */
export function OutcomeChoice({
  choices,
  value,
  suggested,
  busy,
  label,
  onChange
}: {
  choices: UnmatchedChoice[];
  value: UnmatchedChoice | null;
  suggested?: UnmatchedChoice | null;
  busy: boolean;
  label: string;
  onChange: (choice: UnmatchedChoice) => void;
}) {
  const options = OUTCOME_OPTIONS.filter((option) => choices.includes(option.value));
  const help = options.find((option) => option.value === value)?.help;
  return (
    <Stack spacing={0.25}>
      <TextField
        select
        size="small"
        value={value ?? ''}
        disabled={busy}
        onChange={(event) => onChange(event.target.value as UnmatchedChoice)}
        inputProps={{ 'aria-label': label }}
        sx={{ maxWidth: 280 }}
      >
        {options.map((option) => (
          <MenuItem key={option.value} value={option.value}>
            {option.label}
            {suggested === option.value ? ' (suggested)' : ''}
          </MenuItem>
        ))}
      </TextField>
      {help && (
        <Typography variant="caption" color="text.secondary">
          {help}
        </Typography>
      )}
    </Stack>
  );
}

const NOTHING_LIKE_IT: Record<ReturnType<typeof unmatchedOutcome>, string> = {
  new: 'Nothing in your inventory looks like this. It will be added as a new item.',
  order_only: 'Nothing in your inventory looks like this.',
  recorded: 'Already on this order with no item. Find your item to link it, or leave it as it is.',
  unmatched: 'Nothing in your inventory looks like this.'
};

/** Why a row of a style group has no variant offered: the group's style has none for its size, or another row holds it. */
const styleNote = (row: VendorPlanRow): string | null => {
  const note = row.suggested_style;
  if (!note) return null;
  if (note.how === 'no_variant') return `${note.name} has no variant for this size.`;
  if (note.how === 'taken')
    return `Its variant in ${note.name} is already on ${note.conflict_row ? `row ${note.conflict_row}` : 'another row'}.`;
  return null;
};

export default function VendorImportMatchCell({ row, busy, companyId, onChange }: Props) {
  const [showOthers, setShowOthers] = useState(false);
  const [searching, setSearching] = useState(false);
  const state = rowState(row);
  const suggestions = row.suggestions ?? [];

  const link = (id: number | string) => {
    setSearching(false);
    onChange({ item: Number(id) });
  };

  if (row.status === 'problem') return null;

  if (state === 'skipped') {
    if (row.status === 'skipped') return null; // backordered or cancelled: the server's reason is under the name
    return (
      <Button size="small" disabled={busy} onClick={() => onChange({ include: true })}>
        Import this row
      </Button>
    );
  }

  if (state === 'matched') return null;

  if (state === 'linked') {
    return (
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="caption" color="text.secondary">
          Linked by you
        </Typography>
        <Button size="small" disabled={busy} onClick={() => onChange({ item: null })}>
          Undo
        </Button>
      </Stack>
    );
  }

  const [top, ...others] = suggestions;
  const choices = outcomeChoices(row);
  // Only an order recorded as delivered has a third outcome. A row on an order still coming looks as it always did.
  const chooses = choices.includes('order_only');
  const note = top ? null : styleNote(row);
  return (
    <Stack spacing={0.75} sx={{ minWidth: 260 }}>
      {row.link_conflict ? (
        <Typography variant="caption" color="warning.main">
          That item is already on row {row.link_conflict} of this file.
        </Typography>
      ) : null}
      {top ? (
        <SuggestionLine
          suggestion={top}
          busy={busy}
          onAccept={() => link(top.item_id)}
          onReject={() => onChange(rejectFlags(row, top.item_id))}
        />
      ) : (
        <Typography variant="caption" color="text.secondary">
          {note ?? NOTHING_LIKE_IT[unmatchedOutcome(row)]}
        </Typography>
      )}
      {showOthers &&
        others.map((other) => (
          <Box key={other.item_id} sx={{ pl: 1.5, borderLeft: 2, borderColor: 'divider' }}>
            <SuggestionLine
              suggestion={other}
              busy={busy}
              onAccept={() => link(other.item_id)}
              onReject={() => onChange(rejectFlags(row, other.item_id))}
            />
          </Box>
        ))}
      <Stack direction="row" spacing={1.5} alignItems="center">
        {others.length > 0 && (
          <Link component="button" type="button" variant="caption" onClick={() => setShowOthers((value) => !value)}>
            {showOthers ? 'Hide others' : `${others.length} other${others.length === 1 ? '' : 's'}`}
          </Link>
        )}
        <Link component="button" type="button" variant="caption" onClick={() => setSearching((value) => !value)}>
          {searching ? 'Close search' : 'Find another item'}
        </Link>
        {!chooses && (
          <Link component="button" type="button" variant="caption" disabled={busy} onClick={() => onChange({ include: false })}>
            Skip
          </Link>
        )}
      </Stack>
      {searching && <ItemSearch companyId={companyId} busy={busy} onPick={link} />}
      {chooses && (
        <OutcomeChoice
          choices={choices}
          value={unmatchedChoice(row)}
          suggested={row.outcome_default}
          busy={busy}
          label={`If ${row.title || 'this row'} stays unmatched`}
          onChange={(choice) => onChange(outcomePatch([row], choice)[row.row_number])}
        />
      )}
    </Stack>
  );
}
