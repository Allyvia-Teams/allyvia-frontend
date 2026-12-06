// views/inventory/VendorImportMatchCell.tsx
//
// The "Match" cell of one row in the vendor file preview. A row that matched
// nothing by barcode, SKU or an earlier link shows the server's top suggestion
// (name, SKU, cost, score) with Accept / Not this one, the other suggestions on
// request, a search for any other item, and Skip. Nothing is linked until the
// owner presses Accept: each press is a PATCH that returns a fresh plan.
// Words live in vendorImport.ts.

import { useEffect, useRef, useState } from 'react';
import { Box, Button, Chip, CircularProgress, Link, Stack, TextField, Typography } from '@mui/material';

import { getInventoryItemsPage, type LegacyInventoryItem } from 'api/inventory.api';
import { DEFAULT_ITEMS_QUERY } from 'api/inventoryPaging';

import { formatMoney } from './purchasing';
import {
  describeConflict,
  describeSuggestion,
  rejectFlags,
  rowState,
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
          Nothing in your inventory looks like this. It will be added as a new item.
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
        <Link component="button" type="button" variant="caption" disabled={busy} onClick={() => onChange({ include: false })}>
          Skip
        </Link>
      </Stack>
      {searching && <ItemSearch companyId={companyId} busy={busy} onPick={link} />}
    </Stack>
  );
}
