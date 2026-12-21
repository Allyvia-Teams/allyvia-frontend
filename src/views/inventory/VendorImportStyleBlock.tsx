// views/inventory/VendorImportStyleBlock.tsx
//
// One vendor style in the vendor file preview: its name, style code, cost and
// units, its sizes as a compact list with the variant each would link to, and
// the store's style the server suggests for all of them at once. Accept style is
// one answer for the whole group (a PATCH of row flags on its first row); the
// sizes can still be fixed one at a time by opening the block, which shows the
// ordinary rows. Nothing is linked until the owner accepts.
//
// Rendered as table rows inside the preview table. Words live in vendorImport.ts.

import { useEffect, useRef, useState } from 'react';
import { Box, Button, Chip, CircularProgress, Link, Stack, TableCell, TableRow, TextField, Typography } from '@mui/material';

import { getInventoryItemsPage } from 'api/inventory.api';
import { DEFAULT_ITEMS_QUERY } from 'api/inventoryPaging';

import { formatMoney } from './purchasing';
import { OutcomeChoice } from './VendorImportMatchCell';
import {
  acceptStylePatch,
  describeColourAssumed,
  describeLineUp,
  describeStyleConflict,
  describeStyleRow,
  describeSuggestion,
  outcomeChoices,
  outcomePatch,
  rejectStylePatch,
  rowOptionLabel,
  sharedChoice,
  type StyleBlock,
  type VendorPlanRow,
  type VendorRowFlags,
  type VendorStyleRow,
  type VendorStyleSuggestion
} from './vendorImport';

interface Props {
  block: StyleBlock;
  busy: boolean;
  companyId: string | null;
  colSpan: number;
  /** Styles already turned down for this group in this opening of the dialog. */
  rejected: string[];
  onPatch: (rows: Record<number, VendorRowFlags>) => void;
  onReject: (productId: string) => void;
  /** The ordinary preview row, for fixing one size by hand. */
  renderRow: (row: VendorPlanRow) => React.ReactNode;
}

const SEARCH_DELAY_MS = 300;
/** Sizes listed before "and N more". A style rarely has more; a pre-pack file can. */
const COMPACT_LIMIT = 12;

interface FoundStyle {
  id: string;
  name: string;
  styleCode: string;
}

function StyleSearch({ companyId, busy, onPick }: { companyId: string | null; busy: boolean; onPick: (productId: string) => void }) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<FoundStyle[]>([]);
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
      // The item search is the one search the store has. A style is found through any of its items.
      getInventoryItemsPage(companyId, { ...DEFAULT_ITEMS_QUERY, pageSize: 24, search: query, includeHidden: true }, current.signal)
        .then((page) => {
          const styles = new Map<string, FoundStyle>();
          (page.items ?? []).forEach((item) => {
            if (item.product?.id && !styles.has(item.product.id)) {
              styles.set(item.product.id, { id: item.product.id, name: item.product.name, styleCode: item.product.style_code });
            }
          });
          setResults(Array.from(styles.values()).slice(0, 8));
        })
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
    <Stack spacing={0.5} sx={{ maxWidth: 480 }}>
      <TextField
        size="small"
        autoFocus
        placeholder="Search your styles by name"
        value={text}
        onChange={(event) => setText(event.target.value)}
        InputProps={{ endAdornment: loading ? <CircularProgress size={16} /> : undefined }}
      />
      {failed && (
        <Typography variant="caption" color="error">
          The search failed. Try again.
        </Typography>
      )}
      {results.map((style) => (
        <Stack key={style.id} direction="row" spacing={1} alignItems="center">
          <Typography variant="caption" sx={{ flex: 1 }}>
            {[style.name, style.styleCode ? `style ${style.styleCode}` : null].filter(Boolean).join(' · ')}
          </Typography>
          <Button size="small" disabled={busy} onClick={() => onPick(style.id)}>
            Use this style
          </Button>
        </Stack>
      ))}
      {!loading && !failed && text.trim().length >= 2 && results.length === 0 && (
        <Typography variant="caption" color="text.secondary">
          No style answers to that.
        </Typography>
      )}
    </Stack>
  );
}

function StyleSuggestionLine({
  style,
  rows,
  busy,
  onAccept,
  onReject
}: {
  style: VendorStyleSuggestion;
  rows: VendorPlanRow[];
  busy: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  const assumed = describeColourAssumed(style);
  const conflict = describeStyleConflict(style);
  return (
    <Stack spacing={0.25}>
      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
        <Typography variant="body2">
          {[style.name, style.style_code ? `style ${style.style_code}` : null, style.cost ? `cost ${formatMoney(style.cost)}` : null]
            .filter(Boolean)
            .join(' · ')}
        </Typography>
        {style.hidden && <Chip size="small" label="Hidden" variant="outlined" />}
      </Stack>
      <Typography variant="caption" color="text.secondary">
        {describeSuggestion(style)}
      </Typography>
      <Typography variant="caption">{describeLineUp(style, rows)}</Typography>
      {assumed && (
        <Typography variant="caption" color="warning.main">
          {assumed}
        </Typography>
      )}
      {conflict && (
        <Typography variant="caption" color="warning.main">
          {conflict}
        </Typography>
      )}
      <Stack direction="row" spacing={1}>
        <Button size="small" variant="outlined" disabled={busy || style.lined_up === 0} onClick={onAccept}>
          Accept style
        </Button>
        <Button size="small" disabled={busy} onClick={onReject}>
          Not this one
        </Button>
      </Stack>
    </Stack>
  );
}

export default function VendorImportStyleBlock({ block, busy, companyId, colSpan, rejected, onPatch, onReject, renderRow }: Props) {
  const [open, setOpen] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const [searching, setSearching] = useState(false);
  const { group, rows, top, others } = block;

  // What each size meets: the accepted style's line-up, else the top suggestion's.
  const lineUp = new Map<number, VendorStyleRow>((group.answer?.rows ?? top?.rows ?? []).map((entry) => [entry.row_number, entry]));
  const undecided = rows.filter((row) => outcomeChoices(row).length > 0);
  const choices = undecided.length > 0 ? outcomeChoices(undecided[0]) : [];
  const defaults = new Set(undecided.map((row) => row.outcome_default ?? null));
  const accept = (productId: string | null) => {
    setSearching(false);
    onPatch(acceptStylePatch(group, productId));
  };
  const reject = (productId: string) => {
    onReject(productId);
    onPatch(rejectStylePatch(group, rejected, productId));
  };
  const facts = [
    group.style_code ? `Style ${group.style_code}` : null,
    block.cost ? `cost ${formatMoney(block.cost)}` : null,
    `${block.units} ${block.units === 1 ? 'unit' : 'units'}`,
    `${rows.length} ${rows.length === 1 ? 'size' : 'sizes'}`
  ].filter(Boolean);

  return (
    <>
      <TableRow sx={{ bgcolor: 'action.hover' }}>
        <TableCell colSpan={colSpan}>
          <Stack spacing={1}>
            <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" useFlexGap>
              <Typography variant="subtitle2">{group.title || 'Style'}</Typography>
              <Typography variant="caption" color="text.secondary">
                {facts.join(' · ')}
              </Typography>
            </Stack>

            <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 0.25 }}>
              {rows.slice(0, COMPACT_LIMIT).map((row) => {
                const met = lineUp.get(row.row_number);
                return (
                  <Typography key={row.row_number} variant="caption" sx={{ opacity: row.include ? 1 : 0.5 }}>
                    {rowOptionLabel(row)} × {row.quantity ?? 0}
                    {!row.include ? ' (skipped)' : met ? ` to ${describeStyleRow(met)}` : ''}
                  </Typography>
                );
              })}
              {rows.length > COMPACT_LIMIT && (
                <Typography variant="caption" color="text.secondary">
                  and {rows.length - COMPACT_LIMIT} more
                </Typography>
              )}
            </Box>

            {group.answer ? (
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="body2">
                  Linked by you to {group.answer.name}. {describeLineUp(group.answer, rows)}
                </Typography>
                <Button size="small" disabled={busy} onClick={() => accept(null)}>
                  Undo
                </Button>
              </Stack>
            ) : top ? (
              <StyleSuggestionLine
                style={top}
                rows={rows}
                busy={busy}
                onAccept={() => accept(top.product_id)}
                onReject={() => reject(top.product_id)}
              />
            ) : (
              <Typography variant="caption" color="text.secondary">
                Nothing in your inventory looks like this style.
              </Typography>
            )}

            {!group.answer &&
              showOthers &&
              others.map((other) => (
                <Box key={other.product_id} sx={{ pl: 1.5, borderLeft: 2, borderColor: 'divider' }}>
                  <StyleSuggestionLine
                    style={other}
                    rows={rows}
                    busy={busy}
                    onAccept={() => accept(other.product_id)}
                    onReject={() => reject(other.product_id)}
                  />
                </Box>
              ))}

            <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
              {!group.answer && others.length > 0 && (
                <Link component="button" type="button" variant="caption" onClick={() => setShowOthers((value) => !value)}>
                  {showOthers ? 'Hide others' : `${others.length} other ${others.length === 1 ? 'style' : 'styles'}`}
                </Link>
              )}
              {!group.answer && (
                <Link component="button" type="button" variant="caption" onClick={() => setSearching((value) => !value)}>
                  {searching ? 'Close search' : 'Find another style'}
                </Link>
              )}
              <Link component="button" type="button" variant="caption" onClick={() => setOpen((value) => !value)}>
                {open ? 'Hide the sizes' : 'Fix one size by hand'}
              </Link>
            </Stack>
            {searching && !group.answer && <StyleSearch companyId={companyId} busy={busy} onPick={accept} />}

            {choices.includes('order_only') && (
              <Stack spacing={0.25}>
                <Typography variant="caption" color="text.secondary">
                  {undecided.length === rows.length
                    ? 'If this style stays unmatched:'
                    : `For the ${undecided.length} ${undecided.length === 1 ? 'size' : 'sizes'} with no item:`}
                </Typography>
                <OutcomeChoice
                  choices={choices}
                  value={sharedChoice(undecided)}
                  suggested={defaults.size === 1 ? undecided[0].outcome_default : null}
                  busy={busy}
                  label={`If ${group.title || 'this style'} stays unmatched`}
                  onChange={(choice) => onPatch(outcomePatch(undecided, choice))}
                />
              </Stack>
            )}
          </Stack>
        </TableCell>
      </TableRow>
      {open && rows.map((row) => renderRow(row))}
    </>
  );
}
