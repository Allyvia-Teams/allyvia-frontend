import axiosServices from 'utils/axios';
import { buildFeedbackPayload, clampSnoozeDays } from './agentFeedback';
import type { FeedbackInput } from './agentFeedback';

export type { FeedbackInput, FeedbackPayload, FeedbackReasonCode, FeedbackSentiment } from './agentFeedback';

export interface PendingRecommendation {
  id: string;
  recommendation_id: string;
  generated_at: string;
  expires_at: string;
  displayed_at: string | null;
  dismissed_at: string | null;
  recommendation_text: string;
  urgency_score: number;
  impact_score: number;
  confidence_score: number;
  predicted_impact_dollars: string | null;
  signal_sources: Record<string, unknown>;
  // --- ALL-17 feedback loop ---
  // Lifecycle as the server sees it. Widened with `string` because the backend
  // owns this vocabulary and may grow it; the UI branches on the states it
  // knows and treats anything else as pending rather than rendering nothing.
  status?: RecommendationStatus;
  // Coarse category (reorder, staffing, supplier…). Used to group the savings
  // breakdown; free-form for the same reason as `status`.
  rec_type?: string | null;
  // Set when the merchant deferred the card. A value in the PAST means the
  // snooze has lapsed and the card is back — see isBackFromSnooze.
  snoozed_until?: string | null;
  // --- ALL-123 / ALL-152 ---
  // The born-measurable expected value: the same grounded formula the card's
  // predicted_impact_dollars now carries, kept separately so the two can be
  // reconciled. `impact_source` says where the figure came from —
  // "generator_computed" / a formula name = grounded; "llm_estimate" = the
  // model's own number, labelled as such; "none" = no figure.
  expected_value_dollars?: string | null;
  impact_source?: string | null;
  // The registry values stamped at birth (agent/signals.py). [] means the
  // recommendation predates the registry and is unattributed.
  driving_signals?: string[];
  // --- dashboard surfacing (rec-surfacing B1) ---
  // The rank the backend sorted by (0.5*urgency + 0.3*impact + 0.2*confidence)
  // and the sector it filed the row under. Optional: a backend without B1 omits
  // both, and nothing here re-ranks on the client.
  composite_score?: number;
  sector?: Sector;
}

// Where a recommendation lives (backend agent/sectors.py). The dashboard slot
// draws from all four; each sector tab lists only its own.
export type Sector = 'inventory' | 'staffing' | 'finance' | 'general';

// The `?surface=` the pending list accepts. `dashboard` is the single ranked
// slot; `all` is the backend default (every live row, ranked).
export type Surface = 'dashboard' | Sector | 'all';

export type RecommendationStatus = 'pending' | 'accepted' | 'dismissed' | 'snoozed' | string;

// Deterministic, non-LLM facts (duplicate bills, large overdue payables) —
// see agent/graph.py's _compute_alerts. Independent of the two-slot
// recommendation narrative and its score/dollar thresholds.
export interface AgentAlert {
  type: 'duplicate_bill' | 'overdue_payable' | string;
  title: string;
  detail: string;
  source_signal: string;
  vendor: string;
  date: string;
  amount: number;
  key: string;
}

// A recommendation the merchant has been shown on 3+ of the last 5 days without
// acting on it. Reported as a standing digest rather than re-spending one of the
// two recommendation slots on it every run — see agent/graph.py's
// _chronic_items. `days_outstanding` is measured from the item's first
// appearance ever, not from the detection window, so the UI can escalate as it
// ages the same way it does for alerts.
export interface AgentOngoingItem {
  type: 'overstock' | 'reorder' | 'supplier' | 'staffing' | 'other' | string;
  target_skus: string[];
  text: string;
  days_outstanding: number;
  first_surfaced_at: string;
}

// --- ALL-21: recommendation rationale ---------------------------------------
// The grounded evidence behind one recommendation, assembled server-side from
// the columns written at generation time (agent/rationale.py). It is READ, never
// regenerated: a model asked to explain a decision produces a plausible story
// about that decision, which can contradict the numbers on the same card.
//
// Every list may be empty. On a row that predates the born-measurable fields
// (ALL-17 Phase 1) they all are, and that emptiness is the honest answer rather
// than an error.

export interface RationaleSignal {
  key: string;
  source: string;
  // Whether the recommendation actually claimed to rest on this signal, as
  // opposed to it merely being in the payload the agent read.
  cited: boolean;
  facts?: Record<string, string | number | boolean | null>;
  // Set when the signal declined to answer (no location, no PO history…).
  // An abstention is evidence about the recommendation too.
  abstained?: boolean;
  // Set when the signal tool errored.
  unavailable?: boolean;
  reason?: string | null;
  value?: unknown;
}

export interface RationaleGroundTruth {
  metric: string | null;
  baseline_value: string | null;
  baseline_window_days: number | null;
  method: string | null;
  source: string | null;
  sku?: string | null;
  // A plain label ("This item's sales, last 28 days"), never the raw key or SKU.
  // Absent from a backend older than fix/reorder-rationale.
  label?: string;
  // The heading the row sits under ("Sales", "Stock"), from its source.
  group?: string;
  // An item's 0.00 sales baseline beside a pace above zero: the sale lines
  // carry no money (an import fault), so the page leaves the row out.
  unreliable?: boolean;
}

// One fact behind a reorder card, composed from the engine's stored numbers
// (agent/reorder_rationale.py). value is already formatted ("7 days", "$66").
export interface RationaleFact {
  label: string;
  value: string;
  note: string | null;
  group: string;
}

export interface RationaleExpectedValue {
  dollars: string | null;
  period: string | null;
  assumptions: Record<string, unknown>;
  // "computed" = the arithmetic produced it; "llm" = the model guessed and
  // nothing checked it. Shown to the merchant, because it matters.
  basis: string;
  model_estimate?: number | null;
}

export interface RationaleLearnedFact {
  kind: string;
  statement: string;
  confidence: string;
  source: string;
}

export interface RecommendationRationale {
  recommendation_id: string;
  rec_type: string;
  engine_version: string;
  generated_at: string | null;
  // The summary the generator STORED, carried verbatim ("model"), or a reorder
  // card's why composed from its stored numbers at read time ("computed").
  summary: { text: string; source: string } | null;
  signals: RationaleSignal[];
  ground_truth: RationaleGroundTruth[];
  expected_value: RationaleExpectedValue | null;
  learned_facts: RationaleLearnedFact[];
  // The reorder engine's own showing-its-working block, when present.
  computation: Record<string, unknown> | null;
  // The reorder engine's working as labelled, grouped facts. Present only on a
  // reorder card that stored its working; the page falls back to ground_truth.
  facts?: RationaleFact[];
}

export interface PendingRecommendationsResponse {
  recommendations: PendingRecommendation[];
  alerts: AgentAlert[];
  ongoing: AgentOngoingItem[];
  // Inner Circle outreach cards are agent recommendations too, so they would
  // otherwise appear twice — once here and once on This week. The backend
  // EXCLUDES the `outreach_recommender` origins from `recommendations` above
  // and reports how many it held back, so the Dashboard can send the merchant
  // to the one surface that renders them properly rather than half-rendering
  // them here. Optional: a backend without this feature omits it, and the
  // hand-off row simply does not appear.
  inner_circle_pending?: number;
  // Live rows per sector over the FULL live set, whatever `surface` was asked
  // for — so the row the dashboard shows is counted in its own sector. Absent
  // on a backend without B1; read it as `?? {}`.
  remaining_by_sector?: Partial<Record<Sector, number>>;
  total_live?: number;
}

// The verified outcome the weekly ask is anchored to, when there is one.
// Present means the loop has measured a real dollar result the merchant can be
// reminded of before being asked to rate anything.
export interface FeedbackAnchor {
  rec_id: string;
  dollar_value: number;
  metric: string;
  window: string;
}

export interface FeedbackDue {
  due: boolean;
  // null when nothing has been verified yet — the banner falls back to the
  // plain weekly question.
  anchor?: FeedbackAnchor | null;
}

// Realized savings, measured 14-90 days after a merchant acts. `window` is the
// period the total covers ("ytd"); it is never annualized or projected, here or
// anywhere downstream.
// Money arrives as DECIMAL STRINGS ("500.00"), never numbers — the backend
// quantizes and stringifies so no float noise survives. Coerce with Number()
// at the point of comparison, not in the type.
export interface SavingsGate {
  met: boolean;
  verified_recommendations: number;
  required: number;
}

export interface SavingsResponse {
  realized_total_dollars: string;
  by_type: Record<string, string>;
  // Verified dollars by the signal that drove the rec. A rec driven by two
  // signals credits both, so this does NOT sum to the total; by_type does.
  by_signal?: Record<string, string>;
  by_signal_is_additive?: boolean;
  window: string;
  recommendation_count: number;
  // ALL-152 gate C1: the total is shown-worthy only once enough
  // recommendations have a review-cleared, confident outcome.
  gate?: SavingsGate;
}

// The feedback endpoint is idempotent per (pending, sentiment): tapping the
// same thumb twice answers "unchanged" rather than double-counting.
export interface FeedbackSubmitResponse {
  status: 'recorded' | 'unchanged' | string;
}

export interface SnoozeResponse {
  status?: string;
  snoozed_until?: string;
}

export interface GenerateRecommendationSurfaced {
  surfaced: true;
  recommendation_text: string;
  urgency_score: number;
  impact_score: number;
  confidence_score: number;
  predicted_impact_dollars: number | null;
  threshold_cleared: boolean;
  pending_id: string | null;
}

export interface GenerateRecommendationNotSurfaced {
  surfaced: false;
  reason: string;
}

export interface GenerateRecommendationAlreadyGenerated extends PendingRecommendation {
  already_generated: true;
  // Why the run was skipped. "agent_graph_pending" = an agent-written row is
  // still live today (B2). Free-form: the backend owns the vocabulary.
  already_generated_reason?: string;
}

export type GenerateRecommendationResponse =
  | GenerateRecommendationSurfaced
  | GenerateRecommendationNotSurfaced
  | GenerateRecommendationAlreadyGenerated;

class PendingRecommendationsAPI {
  /**
   * The live pending recommendations. `surface` scopes and ranks them
   * server-side (`dashboard` = the single best row across every sector);
   * `limit` caps the rows returned, and only returned rows are marked viewed.
   * `locationId` is one store's view (`X-Location-Id`; the Insights page sends it from `?location_id=`).
   * None of them is sent when absent, so a bare call is exactly the old request.
   */
  static async list(params?: { surface?: Surface; limit?: number; locationId?: string }): Promise<PendingRecommendationsResponse> {
    const query: Record<string, string | number> = {};
    if (params?.surface) query.surface = params.surface;
    if (params?.limit !== undefined) query.limit = params.limit;
    const config: { params?: Record<string, string | number>; headers?: Record<string, string> } = {};
    if (Object.keys(query).length) config.params = query;
    if (params?.locationId) config.headers = { 'X-Location-Id': params.locationId };
    const response = await axiosServices.get('/agent/recommendations/pending/', Object.keys(config).length ? config : undefined);
    return response.data;
  }

  static async dismiss(id: string): Promise<void> {
    await axiosServices.post(`/agent/recommendations/${id}/dismiss/`);
  }

  /**
   * The evidence behind one recommendation (ALL-21).
   *
   * A separate request rather than a field on the pending list: the list is
   * polled and can hold weeks of cards, while a rationale carries the whole
   * signal payload. Fetched only when the merchant opens the card.
   */
  static async rationale(id: string): Promise<RecommendationRationale> {
    const response = await axiosServices.get(`/agent/recommendations/${id}/rationale/`);
    return response.data;
  }

  /**
   * Record a thumbs up/down on one recommendation.
   *
   * Idempotent per (pending, sentiment) server-side, so callers may re-post
   * freely — a repeat tap comes back {status: "unchanged"}. A "down" also
   * dismisses the card server-side; a subsequent "up" un-dismisses it, which is
   * why the UI keeps a declined card on screen rather than removing it outright.
   */
  static async submitFeedback(id: string, input: FeedbackInput): Promise<FeedbackSubmitResponse> {
    const response = await axiosServices.post(`/agent/recommendations/${id}/feedback/`, buildFeedbackPayload(input));
    return response.data;
  }

  /** Defer a recommendation for 1-30 days. Days are clamped, not validated —
   *  see clampSnoozeDays. */
  static async snooze(id: string, days: number): Promise<SnoozeResponse> {
    const response = await axiosServices.post(`/agent/recommendations/${id}/snooze/`, { days: clampSnoozeDays(days) });
    return response.data;
  }

  static async generate(force?: boolean): Promise<GenerateRecommendationResponse> {
    // Observed agent runs take 84–120s. 180s gives the client margin over that
    // while staying under the server ceiling (Cloud Run 300s / gunicorn 330s).
    // If it still aborts, onError falls back to polling the pending list.
    const response = await axiosServices.post('/agent/recommendations/generate/', force ? { force: true } : {}, { timeout: 180000 });
    return response.data;
  }
}

class FeedbackAPI {
  static async isDue(): Promise<FeedbackDue> {
    const response = await axiosServices.get('/agent/feedback/');
    return response.data;
  }

  static async submit(rating: number): Promise<void> {
    await axiosServices.post('/agent/feedback/', { rating });
  }
}

class SavingsAPI {
  static async getSavings(): Promise<SavingsResponse> {
    const response = await axiosServices.get('/agent/savings/');
    return response.data;
  }
}

export class AgentAPI {
  static readonly Recommendations = PendingRecommendationsAPI;
  static readonly Feedback = FeedbackAPI;
  static readonly Savings = SavingsAPI;
}
