// views/inventory/reorderGate.ts
//
// The reorder gate (Fix 1, docs/reorder-gate-fix-prompt.md), as the owner reads it.
//
// The backend judges every would-be reorder suggestion into one of four piles:
//
//   | Repeat item           | Worth it | Pile        | What the owner sees                                  |
//   | yes                   | yes      | reorder     | a suggestion (the live list, as before)              |
//   | no evidence either way| yes      | ask         | "Bring it back?" with Restock and One-time, per style|
//   | yes                   | no       | slow_repeat | a repeat item that is not earning its restock        |
//   | no, or one-time       | no       | hidden      | nothing, with a count and a way to see why           |
//
// Every sentence and every decision the screens make lives here, pure, so it is tested in node; the components
// (ReorderAskSection, ReorderHeldSections, ReorderInbox) only render what this returns.
//
// THE SERVER'S OWN SENTENCE IS NOT WHAT IS SHOWN.
// The backend composes one sentence per reason (`gate.sentence`), in the engine's order. The owner needs fewer,
// plainer sentences that say what the row is ("Sold in 6 of the last 12 months and selling about 2 a week"), so
// they are composed here from `reasons` and `evidence`. `gate.sentence` is kept as the fallback for a reason key
// this file does not know, so a new backend reason is never silently dropped.
// The one exception is the ask row: GET ask/ sends no reasons, so its lead is read from the sentence (`askLead`).
//
// AN ANSWER CANNOT BE TAKEN BACK ON THE SERVER.
// POST ask/answer/ stores the answer on the style and there is no route that clears it. So "undo" is a window
// before the answer is sent: the row leaves the list at once, the toast offers Undo, and the POST goes out when
// the window closes (or at once if the page goes away). See `PendingAnswer`.

import { isUuid } from './purchasing';

// ---------------------------------------------------------------------------
// The wire shapes (read guarded: every field may be missing)
// ---------------------------------------------------------------------------

export type GatePile = 'reorder' | 'ask' | 'slow_repeat' | 'hidden';
export const GATE_PILES: GatePile[] = ['reorder', 'ask', 'slow_repeat', 'hidden'];

export interface GateReason {
  key: string;
  params: Record<string, unknown>;
}

/** `rationale["gate"]["evidence"]`: money and pace are decimal STRINGS, null when not measured. */
export interface GateEvidence {
  months_sold: number;
  variant_months_sold: number;
  receipt_days: number;
  last_receipts: string[];
  /** Units a day while in stock, the style's sizes and colours added. */
  pace: string | null;
  median_pace: string | null;
  compared_with: 'category' | 'store' | string;
  peers: number;
  /** Margin over this order (null when the cost is unknown). */
  margin: string | null;
  /** Sales over this order (only when the cost is unknown). */
  sales_value: string | null;
  /** Units sold in the 28-day velocity window. */
  sales_count: number;
  days_in_stock: number;
  price: string | null;
  cost: string | null;
  suggested_qty: number;
}

export interface GateVerdict {
  pile: GatePile;
  reasons: GateReason[];
  evidence: GateEvidence;
  /** The server's sentence, the fallback for a reason this file does not know. */
  serverSentence: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const toInt = (value: unknown): number => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

const toDecimalString = (value: unknown): string | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return value.trim();
  return null;
};

const isPile = (value: unknown): value is GatePile => typeof value === 'string' && (GATE_PILES as string[]).includes(value);

export const readGateEvidence = (value: unknown): GateEvidence => {
  const body = isObject(value) ? value : {};
  return {
    months_sold: toInt(body.months_sold),
    variant_months_sold: toInt(body.variant_months_sold),
    receipt_days: toInt(body.receipt_days),
    last_receipts: Array.isArray(body.last_receipts) ? body.last_receipts.filter((d): d is string => typeof d === 'string') : [],
    pace: toDecimalString(body.pace),
    median_pace: toDecimalString(body.median_pace),
    compared_with: typeof body.compared_with === 'string' ? body.compared_with : 'store',
    peers: toInt(body.peers),
    margin: toDecimalString(body.margin),
    sales_value: toDecimalString(body.sales_value),
    sales_count: toInt(body.sales_count),
    days_in_stock: toInt(body.days_in_stock),
    price: toDecimalString(body.price),
    cost: toDecimalString(body.cost),
    suggested_qty: toInt(body.suggested_qty)
  };
};

/** A suggestion row's `gate` key, or null when the gate never judged the row (gate off, or a row from before it). */
export const readGateVerdict = (value: unknown): GateVerdict | null => {
  if (!isObject(value) || !isPile(value.pile)) return null;
  const reasons: GateReason[] = Array.isArray(value.reasons)
    ? value.reasons
        .filter((r): r is Record<string, unknown> => isObject(r) && typeof r.key === 'string')
        .map((r) => ({ key: r.key as string, params: isObject(r.params) ? r.params : {} }))
    : [];
  return {
    pile: value.pile,
    reasons,
    evidence: readGateEvidence(value.evidence),
    serverSentence: typeof value.sentence === 'string' ? value.sentence.trim() : ''
  };
};

export interface GateSummary {
  on: boolean;
  /** Suggestions (one per size or colour at a store) in each pile. */
  piles: Record<GatePile, number>;
  /** Per pile, how many suggestions carry each reason. A suggestion can carry more than one. */
  reasons: Record<GatePile, Record<string, number>>;
}

const emptyPiles = (): Record<GatePile, number> => ({ reorder: 0, ask: 0, slow_repeat: 0, hidden: 0 });

/** GET reorder-suggestions/summary/ read without trusting it. A body that is not the summary reads as "gate off". */
export const readGateSummary = (body: unknown): GateSummary => {
  const piles = emptyPiles();
  const reasons: Record<GatePile, Record<string, number>> = { reorder: {}, ask: {}, slow_repeat: {}, hidden: {} };
  if (!isObject(body)) return { on: false, piles, reasons };
  const rawPiles = isObject(body.piles) ? body.piles : {};
  const rawReasons = isObject(body.reasons) ? body.reasons : {};
  GATE_PILES.forEach((pile) => {
    piles[pile] = Math.max(0, toInt(rawPiles[pile]));
    const byReason = isObject(rawReasons[pile]) ? (rawReasons[pile] as Record<string, unknown>) : {};
    Object.entries(byReason).forEach(([key, n]) => {
      const count = Math.max(0, toInt(n));
      if (count > 0) reasons[pile][key] = count;
    });
  });
  return { on: body.gate === 'on', piles, reasons };
};

export interface AskVariant {
  suggestionId: string;
  size: string;
  color: string;
  sku: string;
  onHand: number;
  suggestedQty: number;
}

/** One row of "Bring it back?": a style at a store, never a size. */
export interface AskStyle {
  /** Unique on the page: the same style can be asked about at two stores. */
  key: string;
  productId: string | null;
  name: string;
  styleCode: string | null;
  locationId: string;
  locationName: string;
  canAnswer: boolean;
  evidence: GateEvidence;
  serverSentence: string;
  variants: AskVariant[];
}

/** GET reorder-suggestions/ask/ read without trusting it. Rows with no name or no store are dropped. */
export const readAskStyles = (body: unknown): AskStyle[] => {
  const rows = isObject(body) && Array.isArray(body.styles) ? body.styles : [];
  const out: AskStyle[] = [];
  rows.forEach((row) => {
    if (!isObject(row)) return;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const locationId = typeof row.location_id === 'string' ? row.location_id : '';
    if (!name || !locationId) return;
    const productId = typeof row.product_id === 'string' && row.product_id ? row.product_id : null;
    const variants: AskVariant[] = (Array.isArray(row.variants) ? row.variants : []).filter(isObject).map((v) => ({
      suggestionId: typeof v.suggestion_id === 'string' ? v.suggestion_id : '',
      size: typeof v.size === 'string' ? v.size.trim() : '',
      color: typeof v.color === 'string' ? v.color.trim() : '',
      sku: typeof v.sku === 'string' ? v.sku.trim() : '',
      onHand: toInt(v.on_hand),
      suggestedQty: toInt(v.suggested_qty)
    }));
    out.push({
      key: `${locationId}:${productId ?? `item-${String(row.item_id ?? name)}`}`,
      productId,
      name,
      styleCode: typeof row.style_code === 'string' && row.style_code.trim() ? row.style_code.trim() : null,
      locationId,
      locationName: typeof row.location_name === 'string' ? row.location_name : '',
      // The answer lives on the style: an item with no style cannot be answered (the server says so too).
      canAnswer: row.can_answer === true && productId !== null,
      evidence: readGateEvidence(row.evidence),
      serverSentence: typeof row.sentence === 'string' ? row.sentence.trim() : '',
      variants
    });
  });
  return out;
};

// ---------------------------------------------------------------------------
// Queries (store scope follows the inbox's ?location_id= rule)
// ---------------------------------------------------------------------------

/**
 * `?location_id=` for the ask and summary routes. Only a uuid is sent: anything else would be a 400 from the
 * server, and the inbox's own list drops it the same way (reorder.ts::reorderListQuery). No X-Location-Id header
 * is sent, so the two can never name different stores (that is a 400).
 */
export const gateQuery = (locationId?: string | null): string =>
  isUuid(locationId) ? new URLSearchParams([['location_id', (locationId as string).trim()]]).toString() : '';

/** The suggestions list narrowed to one held pile (`?pile=` and the same store and vendor filters as the inbox). */
export const pileListQuery = (pile: GatePile, filters: { locationId?: string | null; supplierId?: string | null } = {}): string => {
  const params = new URLSearchParams([['pile', pile]]);
  if (isUuid(filters.locationId)) params.append('location_id', (filters.locationId as string).trim());
  if (isUuid(filters.supplierId)) params.append('supplier_id', (filters.supplierId as string).trim());
  return params.toString();
};

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const roundHalfUp = (n: number): number => Math.floor(n + 0.5);

/**
 * A daily rate as a person says it: "about 2 a week", "about one a day". Null when there is no rate.
 * The same steps as the backend's agent/reorder_rationale.py::pace_words, so the two never disagree.
 */
export const paceWords = (pace: string | number | null | undefined): string | null => {
  const rate = typeof pace === 'number' ? pace : pace === null || pace === undefined || pace === '' ? NaN : Number(pace);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const said = (count: number, per: string) => `about ${count === 1 ? 'one' : count} a ${per}`;
  if (rate >= 1) return said(roundHalfUp(rate), 'day');
  const weekly = roundHalfUp(rate * 7);
  if (weekly >= 7) return said(1, 'day');
  if (weekly >= 1) return said(weekly, 'week');
  const monthly = roundHalfUp(rate * 30);
  if (monthly >= 1) return said(monthly, 'month');
  return 'less than one a month';
};

/** "$225", "$12.50". The backend prints "$" for every company (it does not read the currency), so this does too. */
export const moneyWords = (value: string | null | undefined): string | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const whole = Math.abs(abs - Math.round(abs)) < 0.005;
  const text = whole
    ? Math.round(abs).toLocaleString('en-US')
    : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${sign}$${text}`;
};

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const timesWords = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

const monthsOfTwelve = (months: number): string =>
  months <= 0
    ? 'Not sold in any of the last 12 months'
    : months === 1
      ? 'Sold in only one of the last 12 months'
      : `Sold in ${months} of the last 12 months`;

const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The reasons this file can say. Anything else falls back to the server's sentence. */
export const KNOWN_REASONS = [
  'marked_restock',
  'marked_core',
  'received_often',
  'sold_often',
  'one_time',
  'no_history',
  'not_recurring',
  'below_cost',
  'thin',
  'slow',
  'small_order',
  'cost_missing'
] as const;

const param = (reason: GateReason, key: string): unknown => reason.params[key];

/** The recurring switch is on and the style is not ticked, so it is asked about instead of suggested. */
export const NOT_RECURRING_LEAD = 'Not on your recurring list yet.';
const COST_MISSING_SENTENCE = 'The cost is missing, so it is judged on sales instead of margin.';
/** The words that mark the server's "no evidence either way" sentence. */
const NO_HISTORY_MARK = 'nothing yet says it comes back';

/** "No evidence either way", as the owner reads it. Never said about a style with repeat evidence. */
const noHistoryLead = (months: number, receipts: number, hidden: boolean): string => {
  const received = receipts === 0 ? 'never received here' : `received here ${timesWords(receipts)}`;
  const tail = hidden ? '. Looks like a one-time piece.' : ', so nothing yet says it comes back.';
  return `${monthsOfTwelve(months)} and ${received}${tail}`;
};

/** The selling-pace sentence for a row that is worth restocking, with this order's margin (or sales) after it. */
const worthSentence = (evidence: GateEvidence, paceInLead: boolean): string | null => {
  const pace = paceWords(evidence.pace);
  const margin = moneyWords(evidence.margin);
  const sales = moneyWords(evidence.sales_value);
  const order = margin
    ? `this order would earn about ${margin} of margin`
    : sales
      ? `this order would bring in about ${sales} of sales`
      : null;
  if (pace && !paceInLead) return `Selling ${pace} while in stock${order ? `, and ${order}` : ''}.`;
  return order ? `${sentenceCase(order)}.` : null;
};

/**
 * What the owner reads under a row, in two to four short sentences: why it is (or is not) a repeat item, then
 * why it is (or is not) worth restocking, then a note when the cost is missing.
 *
 *   reorder:     "Sold in 6 of the last 12 months and selling about 2 a week. This order would earn about $40 of margin."
 *   ask:         "Sold in only one of the last 12 months and received here once, so nothing yet says it comes back.
 *                 Selling about 3 a week while in stock, and this order would earn about $225 of margin."
 *   slow repeat: "Sold in 5 of the last 12 months. Selling about one a week while in stock, in the slower half of
 *                 what sells in this store."
 *   hidden:      "... Looks like a one-time piece."
 */
export const gateSentence = (verdict: GateVerdict | null | undefined): string => {
  if (!verdict) return '';
  const { pile, reasons, evidence } = verdict;
  const has = (key: string) => reasons.some((r) => r.key === key);
  const worth = pile === 'reorder' || pile === 'ask';
  const out: string[] = [];
  let paceInLead = false;

  reasons.forEach((reason) => {
    switch (reason.key) {
      case 'marked_restock':
        out.push('You said this style comes back.');
        break;
      case 'marked_core':
        out.push('You marked this style as a core item.');
        break;
      case 'received_often':
        out.push(`Received here on ${plural(toInt(param(reason, 'days')), 'separate day', 'separate days')}.`);
        break;
      case 'sold_often': {
        const pace = worth && !has('slow') ? paceWords(evidence.pace) : null;
        paceInLead = paceInLead || pace !== null;
        out.push(`${monthsOfTwelve(toInt(param(reason, 'months')))}${pace ? ` and selling ${pace}` : ''}.`);
        break;
      }
      case 'one_time':
        out.push('You said this is a one-time piece.');
        break;
      case 'no_history':
        out.push(noHistoryLead(toInt(param(reason, 'months')), toInt(param(reason, 'receipts')), pile === 'hidden'));
        break;
      case 'not_recurring':
        out.push(NOT_RECURRING_LEAD);
        break;
      case 'below_cost':
        out.push('Priced at or under its cost, so a restock would lose money.');
        break;
      case 'thin': {
        const units = toInt(param(reason, 'units'));
        const days = toInt(param(reason, 'days'));
        const sold = units === 0 ? 'Nothing sold' : `Sold only ${timesWords(units)}`;
        out.push(`${sold} in ${plural(days, 'day', 'days')} in stock, too little to go on.`);
        break;
      }
      case 'slow': {
        const pace = paceWords(toDecimalString(param(reason, 'pace')) ?? evidence.pace) ?? 'less than one a month';
        const against = param(reason, 'compared_with') === 'category' ? 'its category here' : 'what sells in this store';
        out.push(`Selling ${pace} while in stock, in the slower half of ${against}.`);
        break;
      }
      case 'small_order': {
        const floor = moneyWords(toDecimalString(param(reason, 'floor')));
        const margin = moneyWords(toDecimalString(param(reason, 'margin')));
        const sales = moneyWords(toDecimalString(param(reason, 'sales')));
        if (margin) out.push(`This order would earn about ${margin} of margin${floor ? `, under the ${floor} a restock needs` : ''}.`);
        else if (sales)
          out.push(`This order would bring in about ${sales} of sales${floor ? `, under the ${floor} a restock needs` : ''}.`);
        break;
      }
      case 'cost_missing':
        // Said last, below.
        break;
      default:
        break;
    }
  });

  if (worth) {
    const line = worthSentence(evidence, paceInLead);
    if (line) out.push(line);
  }
  if (has('cost_missing')) out.push(COST_MISSING_SENTENCE);

  const unknown = reasons.some((r) => !(KNOWN_REASONS as readonly string[]).includes(r.key));
  if (unknown && verdict.serverSentence) return verdict.serverSentence;
  return out.join(' ');
};

/** The server's sentence cut into its sentences. A full stop inside a number ("$12.50") does not end one. */
const sentencesOf = (text: string): string[] =>
  (text.match(/[^.]+(?:\.(?!\s|$)[^.]*)*\./g) ?? []).map((part) => part.trim()).filter(Boolean);

/**
 * The repeat evidence the backend's defaults ask for (REORDER_GATE_MIN_MONTHS, REORDER_GATE_MIN_RECEIPTS). Only the
 * fallback below reads them, for a row that came with no sentence.
 */
const REPEAT_MONTHS = 4;
const REPEAT_RECEIPTS = 2;

/** True when the row is asked about because it is not on the recurring list (the recurring switch is on). */
export const askedAsNotRecurring = (style: Pick<AskStyle, 'serverSentence'>): boolean =>
  style.serverSentence.startsWith(NOT_RECURRING_LEAD);

/**
 * Why the row is asked about: the lead of its sentence.
 *
 * THE ASK ROUTE SENDS NO REASONS, only `sentence` and `evidence`. So the server's sentence is the one place that
 * says which reasons the row carries, and it is read for the lead: "Not on your recurring list yet. Sold in 10 of the
 * last 12 months." This used to be rebuilt from the evidence as if every ask row had no history, which told the
 * owner that a style sold in 10 of 12 months had "nothing yet" saying it comes back.
 *
 * The server's "no evidence" sentence is said in this file's words ("Sold in only one of ...", "Not sold in any
 * of ..."), and its cost sentence is left for the end. Every other sentence is the server's, unchanged.
 *
 * With no sentence (an older backend) the lead comes from the evidence, and "nothing yet says it comes back" is
 * said only when the evidence agrees.
 */
const askLead = (style: AskStyle): string[] => {
  const { evidence } = style;
  const said = sentencesOf(style.serverSentence).filter((part) => part !== COST_MISSING_SENTENCE);
  if (said.length > 0) {
    return said.map((part) => (part.includes(NO_HISTORY_MARK) ? noHistoryLead(evidence.months_sold, evidence.receipt_days, false) : part));
  }
  const months = evidence.months_sold >= REPEAT_MONTHS;
  const receipts = evidence.receipt_days >= REPEAT_RECEIPTS;
  if (!months && !receipts) return [noHistoryLead(evidence.months_sold, evidence.receipt_days, false)];
  return [
    ...(receipts ? [`Received here on ${plural(evidence.receipt_days, 'separate day', 'separate days')}.`] : []),
    ...(months || evidence.months_sold > 0 ? [`${monthsOfTwelve(evidence.months_sold)}.`] : [])
  ];
};

/** The ask row's sentence: why it is asked about, then what it is selling and what this order would earn. */
export const askSentence = (style: AskStyle): string => {
  const worth = worthSentence(style.evidence, false);
  const costMissing = style.evidence.cost === null || style.serverSentence.includes(COST_MISSING_SENTENCE);
  return [...askLead(style), ...(worth ? [worth] : []), ...(costMissing ? [COST_MISSING_SENTENCE] : [])].join(' ');
};

/**
 * The sizes line of an ask row. It does NOT say "sold out" unless it is: the ask pile is a would-be reorder, and
 * a style can be running low with stock still on the shelf (the rig's Rain Jacket had 5 left).
 *   "Sold out in M and L" · "S: 2 left" · "Sold out" (one size) · "5 left"
 */
export const askSizesLine = (variants: AskVariant[]): string => {
  const label = (v: AskVariant) => [v.size, v.color].filter(Boolean).join(' ');
  const named = variants.filter((v) => label(v) !== '');
  const out = variants.filter((v) => v.onHand <= 0);
  const low = variants.filter((v) => v.onHand > 0);
  if (named.length === 0) {
    const total = variants.reduce((sum, v) => sum + Math.max(0, v.onHand), 0);
    return total <= 0 ? 'Sold out' : `${total} left`;
  }
  const join = (labels: string[]) =>
    labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  const parts: string[] = [];
  if (out.length) parts.push(`Sold out in ${join(out.map(label).filter(Boolean))}`);
  low.forEach((v) => parts.push(`${label(v) || 'Other'}: ${v.onHand} left`));
  return parts.join(' · ');
};

// ---------------------------------------------------------------------------
// Sections, counts and the footer line
// ---------------------------------------------------------------------------

export const ASK_TITLE = 'Bring it back?';
export const ASK_BLURB =
  'Selling well, but nothing yet says these come back. Answer once per style: Restock puts it on the reorder list, One-time stops asking. Your answer applies at every store.';
/** The blurb when the rows are asked about because they are not on the recurring list. */
export const ASK_BLURB_NOT_RECURRING =
  'Selling well, but not on your recurring list yet. Answer once per style: Restock puts it on the reorder list, One-time stops asking. Your answer applies at every store.';

/** The ask section's blurb. With the recurring switch off no row is "not recurring", so the old words stand. */
export const askBlurb = (styles: ReadonlyArray<Pick<AskStyle, 'serverSentence'>>): string =>
  styles.some(askedAsNotRecurring) ? ASK_BLURB_NOT_RECURRING : ASK_BLURB;

// ---------------------------------------------------------------------------
// Questions as things to do (the Today tab and the workspace header)
// ---------------------------------------------------------------------------
//
// `questions` is the number of ask styles waiting, or null when they are not counted: the recurring switch is off,
// the reader is not an admin (the ask route is admin only), or the read has not come back. Null changes nothing, so a
// store with the switch off reads exactly as it did before.

const waiting = (questions: number | null | undefined): number =>
  typeof questions === 'number' && questions > 0 ? Math.floor(questions) : 0;

/** "1 question" / "10 questions". */
export const questionsLabel = (questions: number): string => plural(questions, 'question', 'questions');

/** The header's "things to do": the cards, and the questions waiting with them. Null while the cards are unknown. */
export const thingsToDo = (cards: number | null, questions: number | null | undefined): number | null =>
  cards === null ? null : cards + waiting(questions);

/** The Today tab's inbox section title: "All reorder suggestions (3)", or "Reorder suggestions (0), 10 questions". */
export const inboxSectionTitle = (suggestions: number | null, questions: number | null | undefined): string => {
  const n = waiting(questions);
  if (n === 0) return suggestions === null ? 'All reorder suggestions' : `All reorder suggestions (${suggestions})`;
  return `${suggestions === null ? 'Reorder suggestions' : `Reorder suggestions (${suggestions})`}, ${questionsLabel(n)}`;
};

/** The section opens by itself when questions are waiting and there is no suggestion to read first. */
export const inboxOpensForQuestions = (suggestions: number | null, questions: number | null | undefined): boolean =>
  waiting(questions) > 0 && suggestions === 0;

export const TODAY_EMPTY = 'No inventory recommendations right now.';
export const TODAY_QUESTIONS_LINK = 'Go to the questions';

/** Today's line when there are no cards: the old sentence, or the questions waiting below. */
export const todayEmptyLine = (questions: number | null | undefined): string => {
  const n = waiting(questions);
  if (n === 0) return TODAY_EMPTY;
  return `Nothing to reorder right now, but ${questionsLabel(n)} about bringing a style back ${n === 1 ? 'is' : 'are'} waiting for your answer below.`;
};

export const SLOW_TITLE = 'Repeat items that are not earning a restock';
export const HIDDEN_TITLE = 'Not shown in the reorder list';
export const HIDDEN_BLURB =
  'These sold down, but nothing says they come back, or you said they are one-time pieces, so no reorder is suggested.';
export const SLOW_BLURB = 'These come back, but a reorder now would sell slowly, earn too little or lose money, so none is suggested.';

/** "1 style" / "35 styles": what the ask section's count counts (rows on screen, never sizes). */
export const askCountLabel = (styles: number): string => plural(styles, 'style', 'styles');

/** "2 items": the slow section counts suggestions (one per size or colour at a store), as its rows do. */
export const itemCountLabel = (items: number): string => plural(items, 'item', 'items');

/**
 * The one quiet line at the foot of the inbox, or null when nothing is hidden:
 * "76 sold-through items are not shown". Nothing is hidden without a way to see it, so the component makes this
 * line the button that opens the hidden list.
 */
export const hiddenLine = (hidden: number): string | null =>
  hidden > 0 ? `${hidden} sold-through ${hidden === 1 ? 'item is' : 'items are'} not shown` : null;

const REASON_LABELS: Record<string, string> = {
  no_history: 'nothing says it comes back',
  one_time: 'you said one-time',
  thin: 'too few sales to judge',
  slow: 'selling slowly',
  below_cost: 'priced at or under cost',
  small_order: 'the order would earn too little',
  cost_missing: 'cost missing'
};

/** "Why: nothing says it comes back (40), too few sales to judge (31), selling slowly (12). An item can have more than one reason." */
export const hiddenReasonsLine = (reasons: Record<string, number>): string | null => {
  const entries = Object.entries(reasons)
    .filter(([key, n]) => n > 0 && key in REASON_LABELS && key !== 'cost_missing')
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (entries.length === 0) return null;
  const said = entries.map(([key, n]) => `${REASON_LABELS[key]} (${n})`).join(', ');
  const why = `${said.charAt(0).toUpperCase()}${said.slice(1)}`;
  return `Why: ${why}.${entries.length > 1 ? ' An item can have more than one reason.' : ''}`;
};

export interface EmptyState {
  title: string;
  description: string;
}

/**
 * What the live list says when it is empty. "Nothing needs reordering today" and "nothing to show because every
 * sold-out item looks one-time" are different facts, and the owner is told which one is true.
 *
 * `summary` is null when the gate's counts are unknown (the route failed, or a backend without the gate): then
 * the old sentence stands, and nothing is claimed about what is held.
 */
export const reorderEmptyState = (args: { filtered: boolean; summary: GateSummary | null; askStyles: number }): EmptyState => {
  const { filtered, summary, askStyles } = args;
  if (filtered) {
    return {
      title: 'No suggestions match these filters',
      description: 'Clear a filter, or widen the status selection to include dismissed, ordered and superseded suggestions.'
    };
  }
  if (!summary || !summary.on) {
    return {
      title: 'Nothing to reorder',
      description: 'The engine has no live suggestions for your company. Regenerate to recompute from today’s stock and sales.'
    };
  }
  const { slow_repeat: slow, hidden } = summary.piles;
  if (askStyles > 0) {
    return {
      title: 'Nothing is a sure reorder today',
      description: `${askCountLabel(askStyles)} ${askStyles === 1 ? 'is' : 'are'} selling well but waiting for your answer below.`
    };
  }
  if (slow === 0 && hidden === 0) {
    return { title: 'Nothing needs reordering today', description: 'Nothing has sold down to the point of needing a restock.' };
  }
  if (slow === 0) {
    return {
      title: 'Nothing to show: every sold-out item looks one-time',
      description: 'The items that sold down have no sign they come back. They are listed at the foot of this page with the reason.'
    };
  }
  return {
    title: 'Nothing worth reordering today',
    description:
      'What sold down is either one-time or a repeat item that is not earning its restock. Both are listed below with the reason.'
  };
};

// ---------------------------------------------------------------------------
// Answers and undo
// ---------------------------------------------------------------------------

export type AskChoice = 'restock' | 'one_time';

export interface AnswerPayload {
  product_id: string;
  choice: AskChoice;
}

/** What POST ask/answer/ is sent, or null when the row cannot be answered (an item with no style). */
export const answerPayload = (style: Pick<AskStyle, 'productId' | 'canAnswer'>, choice: AskChoice): AnswerPayload | null => {
  if (!style.canAnswer || !isUuid(style.productId)) return null;
  if (choice !== 'restock' && choice !== 'one_time') return null;
  return { product_id: (style.productId as string).trim(), choice };
};

/** How long an answer waits before it is sent, so Undo can take it back. The server has no "un-answer". */
export const ANSWER_UNDO_MS = 6000;

/** An answer given but not yet sent. Keyed by style: the answer applies to the style at every store. */
export interface PendingAnswer {
  productId: string;
  choice: AskChoice;
  name: string;
  /** The suggestions this answer would release (restock) or hide (one-time), across the stores on screen. */
  suggestions: number;
  stores: number;
}

/** The pending answers after one more. Answering a style again replaces its earlier pending answer. */
export const withAnswer = (pending: PendingAnswer[], styles: AskStyle[], productId: string, choice: AskChoice): PendingAnswer[] => {
  const rows = styles.filter((s) => s.productId === productId);
  if (rows.length === 0) return pending;
  const next: PendingAnswer = {
    productId,
    choice,
    name: rows[0].name,
    suggestions: rows.reduce((sum, s) => sum + s.variants.length, 0),
    stores: new Set(rows.map((s) => s.locationId)).size
  };
  return [...pending.filter((p) => p.productId !== productId), next];
};

export const withoutAnswer = (pending: PendingAnswer[], productId: string): PendingAnswer[] =>
  pending.filter((p) => p.productId !== productId);

/** The ask rows still on screen: an answered style leaves at once, at every store it was listed for. */
export const visibleAskStyles = (styles: AskStyle[], pending: PendingAnswer[]): AskStyle[] => {
  const answered = new Set(pending.map((p) => p.productId));
  return styles.filter((s) => s.productId === null || !answered.has(s.productId));
};

/** The toast for an answer still inside its Undo window. */
export const answerToast = (answer: PendingAnswer): string => {
  const everywhere = answer.stores > 1 ? ' This applies at every store.' : '';
  if (answer.choice === 'restock') {
    const what = answer.suggestions === 1 ? 'Its suggestion joins' : `Its ${answer.suggestions} suggestions join`;
    return `Bringing back ${answer.name}. ${what} the reorder list in a moment.${everywhere}`;
  }
  return `${answer.name} marked one-time. It will not be asked about again.${everywhere}`;
};

export const UNDO_LABEL = 'Undo';

/** What the page says once the server has the answer: its own counts, never the ones guessed before. */
export const answerSavedNotice = (answer: Pick<PendingAnswer, 'name' | 'choice'>, body: unknown): string => {
  const result = isObject(body) ? body : {};
  if (answer.choice === 'restock') {
    const released = toInt(result.released);
    return released > 0
      ? `${answer.name}: ${plural(released, 'suggestion', 'suggestions')} moved to the reorder list.`
      : `${answer.name} saved as a repeat item. Nothing was waiting to be reordered.`;
  }
  const hidden = toInt(result.hidden);
  return `${answer.name} saved as one-time${hidden > 0 ? `; ${plural(hidden, 'suggestion', 'suggestions')} hidden` : ''}.`;
};

export const answerFailedNotice = (answer: Pick<PendingAnswer, 'name'>, detail: string): string =>
  `Your answer for ${answer.name} was not saved: ${detail} It is back in the list.`;

// ---------------------------------------------------------------------------
// Page rules
// ---------------------------------------------------------------------------

/** The ask list can be long (69 suggestions, about 35 styles, on the Daisy-like rig): show it a page at a time. */
export const ASK_PAGE_SIZE = 10;

export const askPage = (styles: AskStyle[], shown: number): { rows: AskStyle[]; more: number } => {
  const limit = Math.max(ASK_PAGE_SIZE, shown);
  return { rows: styles.slice(0, limit), more: Math.max(0, styles.length - limit) };
};

export const showMoreLabel = (more: number): string => `Show ${Math.min(more, ASK_PAGE_SIZE)} more of ${more}`;

/**
 * Whether the held-back sections are drawn under the list, and if not, the one line that says why.
 *
 * - Not an admin: the ask, summary and answer routes are admin-only, so they are not called and nothing is drawn.
 * - A status filter (dismissed, ordered, superseded): the page is showing history, not today's piles.
 * - A vendor filter: the ask list and the counts are per store and cannot be narrowed by vendor, so a count beside
 *   a vendor-filtered list would be a different population. Said, not hidden.
 */
export const gateSectionsShown = (args: {
  isAdmin: boolean;
  statuses: string[];
  supplierId: string;
}): { shown: boolean; note: string | null } => {
  if (!args.isAdmin) return { shown: false, note: null };
  if (args.statuses.length > 0) return { shown: false, note: null };
  if (args.supplierId) {
    return {
      shown: false,
      note: 'Items held back from reordering are listed with the vendor filter cleared: they are counted per store, not per vendor.'
    };
  }
  return { shown: true, note: null };
};

/**
 * What to show when a gate route fails. A 404 is a backend without the gate (the sections are simply not drawn);
 * anything else is said, so a failure never reads as "nothing held back".
 */
export const gateLoadProblem = (status: number | null | undefined, detail: string): string | null =>
  status === 404 ? null : `Could not load the items held back from reordering: ${detail}`;
