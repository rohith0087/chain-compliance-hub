// Turns the agent's tool results into what the chat draws under an answer:
// charts (`visuals`), one-click next steps (`actions`) and a confirm bar for
// a write the agent is waiting on (`confirm`). Everything here is computed
// from the tool results themselves, never from the model's prose, so a chart
// can't show a number the data doesn't have.
//
// Pure TypeScript (no Deno or network imports) so the web app's unit tests
// can import it directly.

/* eslint-disable @typescript-eslint/no-explicit-any -- tool results are
   loosely shaped JSON from two dozen tools; each reader checks what it uses. */

export type Tone = 'good' | 'warn' | 'crit' | 'neutral';

export type OpenTarget =
  | { type: 'tab'; tab: string }
  | { type: 'route'; path: string };

export interface TileVisual {
  kind: 'tiles';
  id: string;
  title: string;
  score?: { value: number; label: string; tone: Tone };
  tiles: { label: string; value: number; tone: Tone; hint?: string }[];
  split?: { label: string; value: number; tone: Tone }[];
}

export interface RankVisual {
  kind: 'rank';
  id: string;
  title: string;
  subtitle?: string;
  max: number;
  unit?: string;
  rows: { label: string; value: number; tone: Tone; level: string; note?: string }[];
}

export interface RunwayVisual {
  kind: 'runway';
  id: string;
  title: string;
  subtitle?: string;
  horizonDays: number;
  rows: { label: string; sub?: string; days: number; date: string; tone: Tone }[];
}

export interface TrendVisual {
  kind: 'trend';
  id: string;
  title: string;
  subtitle?: string;
  labels: string[];
  series: { name: string; data: number[] }[];
}

export interface CoaVisual {
  kind: 'coa';
  id: string;
  title: string;
  subtitle?: string;
  rows: { name: string; display: string; ratio: number | null; limit: string; tone: Tone; flag?: string }[];
}

export interface ChecklistVisual {
  kind: 'checklist';
  id: string;
  title: string;
  subtitle?: string;
  supplier?: string;
  done: number;
  total: number;
  items: { label: string; ok: boolean }[];
}

export type DocStatusState = 'none' | 'requested' | 'in_review' | 'rejected' | 'approved' | 'expiring' | 'expired';

export interface DocStatusVisual {
  kind: 'docstatus';
  id: string;
  title: string;
  subtitle?: string;
  supplier?: string;
  rows: {
    label: string;
    state: DocStatusState;
    tone: Tone;
    /** "Requested Nov 2 · due Nov 16 · 18 days overdue" */
    detail: string;
    requiredBy: string[];
  }[];
}

export interface FrameworkRow {
  code: string;
  name: string;
  authority?: string | null;
  /** "All suppliers", "Test Client only", "6 suppliers" */
  scope: string;
  since?: string | null;
  by?: string | null;
  total: number;
  met: number;
  pending: number;
  gaps: number;
  evidence?: { label: string; status: 'met' | 'pending' | 'missing' }[];
}

export interface FrameworkSuggestion {
  code: string;
  name: string;
  authority?: string | null;
  reason: string;
  /** Has a published version with requirements, so it can be activated now. */
  ready: boolean;
  documents: string[];
}

export interface FrameworksVisual {
  kind: 'frameworks';
  id: string;
  title: string;
  subtitle?: string;
  supplier?: string;
  active: FrameworkRow[];
  suggested: FrameworkSuggestion[];
}

export interface ResearchVisual {
  kind: 'research';
  id: string;
  title: string;
  subtitle?: string;
  summary: string;
  findings: { name: string; detail?: string; authority?: string }[];
  sources: { title: string; url: string; host: string }[];
}

export interface TemplateVisual {
  kind: 'template';
  id: string;
  title: string;
  subtitle?: string;
  status: 'draft' | 'saved';
  documentType: string;
  sections: { heading: string; fields: string[] }[];
  fieldCount: number;
}

export type ChatVisual =
  | TileVisual
  | RankVisual
  | RunwayVisual
  | TrendVisual
  | CoaVisual
  | ChecklistVisual
  | FrameworksVisual
  | ResearchVisual
  | TemplateVisual
  | DocStatusVisual;

export interface ChatAction {
  id: string;
  label: string;
  style: 'primary' | 'secondary';
  icon: 'send' | 'mail' | 'doc' | 'open' | 'chart' | 'search';
  /** Sent as the user's next message. */
  prompt?: string;
  /** Or: navigates in the workspace. */
  open?: OpenTarget;
}

export interface ChatConfirm {
  label: string;
  yes: string;
  no: string;
}

export interface ToolRun {
  name: string;
  args: Record<string, unknown>;
  result: any;
}

export interface PendingActionLike {
  type?: string | null;
  params?: Record<string, any> | null;
  awaitingConfirmation?: boolean;
}

const DAY = 86_400_000;

const list = (items: string[], max = 3): string => {
  const shown = items.slice(0, max);
  const rest = items.length - shown.length;
  if (rest > 0) return `${shown.join(', ')} and ${rest} more`;
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
};

const possessive = (name: string) => (/s$/i.test(name.trim()) ? `${name.trim()}'` : `${name.trim()}'s`);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Compliance acronyms keep their capitals: "sqf_certificate" -> "SQF certificate".
const ACRONYMS: Record<string, string> = {
  sqf: 'SQF', coi: 'COI', coa: 'COA', haccp: 'HACCP', gmp: 'GMP', brc: 'BRC', brcgs: 'BRCGS', fda: 'FDA', iso: 'ISO',
  fsma: 'FSMA', fsvp: 'FSVP', gfsi: 'GFSI', sds: 'SDS', usda: 'USDA', esg: 'ESG', w9: 'W-9', w8: 'W-8', nda: 'NDA',
  ifs: 'IFS', fssc: 'FSSC', pcqi: 'PCQI', ppm: 'ppm', id: 'ID', us: 'US', eu: 'EU', uk: 'UK',
};
export const humanize = (s: string) =>
  s
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w, i) => ACRONYMS[w.toLowerCase()] ?? (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');

function toneForScore(score: number): Tone {
  if (score >= 85) return 'good';
  if (score >= 60) return 'warn';
  return 'crit';
}

// ---------------------------------------------------------------------------
// Real supplier risk, scored from the buyer's own documents and requests.
// ---------------------------------------------------------------------------

export interface RiskInputDoc {
  supplier_id: string | null;
  status: string | null;
  expiration_date: string | null;
  document_type?: string | null;
}

export interface RiskInputRequest {
  supplier_id: string | null;
  status: string | null;
  due_date: string | null;
  document_type?: string | null;
}

export interface SupplierRiskRow {
  supplier_id: string;
  supplier_name: string;
  risk_score: number;
  risk_level: 'High' | 'Medium' | 'Low';
  drivers: string[];
  counts: {
    approved: number;
    pending_review: number;
    rejected: number;
    expired: number;
    expiring_30d: number;
    overdue_requests: number;
    open_requests: number;
  };
  next_expiry: string | null;
}

/**
 * Scores each supplier 0–100 from what is actually on file: expired and
 * rejected documents, overdue requests, renewals due inside 30 days and
 * documents still waiting on review. Higher is riskier.
 */
export function scoreSupplierRisk(
  suppliers: { id: string; name: string }[],
  docs: RiskInputDoc[],
  requests: RiskInputRequest[],
  now: Date = new Date(),
): SupplierRiskRow[] {
  const t = now.getTime();
  return suppliers
    .map((s) => {
      const mine = docs.filter((d) => d.supplier_id === s.id);
      const reqs = requests.filter((r) => r.supplier_id === s.id);
      const exp = (d: RiskInputDoc) => (d.expiration_date ? new Date(d.expiration_date).getTime() : NaN);
      const counts = {
        approved: mine.filter((d) => d.status === 'approved').length,
        pending_review: mine.filter((d) => d.status === 'pending_review' || d.status === 'pending').length,
        rejected: mine.filter((d) => d.status === 'rejected').length,
        expired: mine.filter((d) => exp(d) < t).length,
        expiring_30d: mine.filter((d) => exp(d) >= t && exp(d) <= t + 30 * DAY).length,
        overdue_requests: reqs.filter((r) => r.status === 'pending' && r.due_date && new Date(r.due_date).getTime() < t).length,
        open_requests: reqs.filter((r) => r.status === 'pending').length,
      };
      const raw =
        counts.expired * 25 +
        counts.overdue_requests * 15 +
        counts.rejected * 12 +
        counts.expiring_30d * 8 +
        counts.pending_review * 3 +
        // Nothing approved on file at all is a risk of its own.
        (counts.approved === 0 ? 20 : 0);
      const risk_score = Math.min(100, raw);
      const drivers: string[] = [];
      if (counts.expired) drivers.push(`${plural(counts.expired, 'expired document')}`);
      if (counts.overdue_requests) drivers.push(`${plural(counts.overdue_requests, 'overdue request')}`);
      if (counts.rejected) drivers.push(`${plural(counts.rejected, 'rejected document')}`);
      if (counts.expiring_30d) drivers.push(`${counts.expiring_30d} expiring within 30 days`);
      if (counts.pending_review) drivers.push(`${counts.pending_review} awaiting review`);
      if (counts.approved === 0) drivers.push('nothing approved on file');
      const upcoming = mine
        .map((d) => d.expiration_date)
        .filter((d): d is string => !!d && new Date(d).getTime() >= t)
        .sort();
      return {
        supplier_id: s.id,
        supplier_name: s.name,
        risk_score,
        risk_level: (risk_score >= 60 ? 'High' : risk_score >= 30 ? 'Medium' : 'Low') as SupplierRiskRow['risk_level'],
        drivers,
        counts,
        next_expiry: upcoming[0] ?? null,
      };
    })
    .sort((a, b) => b.risk_score - a.risk_score || a.supplier_name.localeCompare(b.supplier_name));
}

// ---------------------------------------------------------------------------
// Visuals
// ---------------------------------------------------------------------------

function parseCoaValue(v: unknown): number | null {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (s === 'nd' || s === 'negative' || s === 'absent' || s === 'not detected') return 0;
  const m = s.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

const levelTone = (level: string): Tone => (/high/i.test(level) ? 'crit' : /medium/i.test(level) ? 'warn' : 'good');

const STATE_TONE: Record<DocStatusState, Tone> = {
  none: 'neutral',
  requested: 'warn',
  in_review: 'warn',
  rejected: 'crit',
  approved: 'good',
  expiring: 'warn',
  expired: 'crit',
};

const shortDate = (iso?: string | null) =>
  iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';

/** One plain line on where a document stands (from check_document_status). */
export function situationDetail(s: any): string {
  const o = s?.open_request;
  const a = s?.approved_document;
  const l = s?.latest_document;
  const left = (d?: number | null) => (d === null || d === undefined ? '' : d < 0 ? ` · expired ${-d} days ago` : ` · ${d} days left`);
  switch (s?.state as DocStatusState) {
    case 'requested':
      return [`Requested ${shortDate(o?.requested_on)}`, o?.due_date ? `due ${shortDate(o.due_date)}` : '', o?.days_overdue ? `${o.days_overdue} days overdue` : '', o?.has_rejected_upload ? 'last file rejected' : '']
        .filter(Boolean)
        .join(' · ');
    case 'in_review':
      return `Uploaded ${shortDate(l?.uploaded_on)} · waiting for your review`;
    case 'rejected':
      return `Last file rejected (${shortDate(l?.uploaded_on)}) · nothing open`;
    case 'approved':
    case 'expiring':
    case 'expired':
      return a?.expiration_date ? `Approved · expires ${shortDate(a.expiration_date)}${left(a.days_left)}` : 'Approved · no expiry date on file';
    default:
      return 'Never requested';
  }
}

const STATE_LABEL: Record<DocStatusState, string> = {
  none: 'Not requested',
  requested: 'Requested',
  in_review: 'In review',
  rejected: 'Rejected',
  approved: 'Approved',
  expiring: 'Expiring',
  expired: 'Expired',
};
export const docStateLabel = (s: DocStatusState) => STATE_LABEL[s] ?? s;

export function buildVisuals(runs: ToolRun[], now: Date = new Date()): ChatVisual[] {
  const out: ChatVisual[] = [];
  const t = now.getTime();

  for (const [i, run] of runs.entries()) {
    const r = run.result;
    if (!r || r.success === false) continue;
    const id = `${run.name}-${i}`;

    switch (run.name) {
      case 'get_compliance_metrics': {
        const m = r.metrics;
        if (!m || !m.total_documents) break;
        out.push({
          kind: 'tiles',
          id,
          title: r.window_days ? `Compliance, last ${r.window_days} days` : 'Compliance at a glance',
          score: { value: m.compliance_score ?? 0, label: 'approved', tone: toneForScore(m.compliance_score ?? 0) },
          tiles: [
            { label: 'Suppliers', value: m.total_suppliers ?? 0, tone: 'neutral' },
            { label: 'Awaiting review', value: m.pending ?? 0, tone: m.pending ? 'warn' : 'neutral' },
            { label: 'Expiring in 30 days', value: m.expiring_soon ?? 0, tone: m.expiring_soon ? 'warn' : 'good' },
            { label: 'Expired', value: m.expired ?? 0, tone: m.expired ? 'crit' : 'good' },
          ],
          split: [
            { label: 'Approved', value: m.approved ?? 0, tone: 'good' },
            { label: 'Pending', value: m.pending ?? 0, tone: 'warn' },
            { label: 'Rejected', value: m.rejected ?? 0, tone: 'crit' },
          ].filter((p) => p.value > 0) as TileVisual['split'],
        });
        break;
      }

      case 'rank_supplier_risk': {
        const rows = (r.suppliers ?? []) as SupplierRiskRow[];
        if (rows.length === 0) break;
        out.push({
          kind: 'rank',
          id,
          title: 'Supplier risk, ranked',
          subtitle: `Scored from documents and requests on file · ${plural(r.total_suppliers ?? rows.length, 'supplier')}`,
          max: 100,
          rows: rows.slice(0, 8).map((s) => ({
            label: s.supplier_name,
            value: s.risk_score,
            tone: levelTone(s.risk_level),
            level: s.risk_level,
            note: s.drivers.slice(0, 2).join(' · ') || 'No open issues',
          })),
        });
        break;
      }

      case 'query_supplier_risk': {
        const rows = (r.suppliers ?? []) as any[];
        if (rows.length < 2) break;
        out.push({
          kind: 'rank',
          id,
          title: 'Supplier risk scores',
          subtitle: 'Sample risk dataset',
          max: 100,
          rows: rows
            .slice()
            .sort((a, b) => (b.risk_score ?? 0) - (a.risk_score ?? 0))
            .slice(0, 8)
            .map((s) => ({
              label: s.name ?? s.supplier_name ?? 'Supplier',
              value: Number(s.risk_score) || 0,
              tone: levelTone(String(s.risk_level ?? '')),
              level: String(s.risk_level ?? ''),
              note: Array.isArray(s.top_drivers) ? s.top_drivers.slice(0, 2).map((d: any) => (typeof d === 'string' ? d : d?.driver ?? d?.name)).filter(Boolean).join(' · ') : undefined,
            })),
        });
        break;
      }

      case 'query_documents': {
        const docs = ((r.documents ?? []) as any[]).filter((d) => d.expiration_date);
        if (docs.length < 2) break;
        const rows = docs
          .map((d) => {
            const days = Math.round((new Date(d.expiration_date).getTime() - t) / DAY);
            return {
              label: d.title || humanize(d.document_type || 'Document'),
              sub: d.supplier_name || undefined,
              days,
              date: String(d.expiration_date).slice(0, 10),
              tone: (days < 0 ? 'crit' : days <= 30 ? 'warn' : 'good') as Tone,
            };
          })
          .sort((a, b) => a.days - b.days)
          .slice(0, 8);
        const horizon = Math.max(30, Math.min(365, Math.ceil(Math.max(...rows.map((x) => Math.abs(x.days)), 30) / 30) * 30));
        const expired = rows.filter((x) => x.days < 0).length;
        out.push({
          kind: 'runway',
          id,
          title: 'Expiry runway',
          subtitle: expired ? `${expired} already expired · soonest first` : 'Days left on each document · soonest first',
          horizonDays: horizon,
          rows,
        });
        break;
      }

      case 'generate_visualization_code': {
        // The old custom-code chart can't run under the site's CSP; draw its
        // data with the native charts instead.
        const rows = (Array.isArray(r.data) ? r.data : []).filter((d: any) => d && typeof d === 'object' && 'name' in d);
        if (rows.length < 2) break;
        const keys = Object.keys(rows[0]).filter((k) => k !== 'name' && rows.every((d: any) => typeof d[k] === 'number' || d[k] == null));
        if (!keys.length) break;
        const title = String(r.chart_config?.title || r.summary || 'Chart');
        const timeLike = rows.every((d: any) => /^\d{4}-\d{2}(-\d{2})?$|^[A-Z][a-z]{2} \d{1,2}$|^W\d+/.test(String(d.name)));
        if (timeLike || keys.length > 1) {
          out.push({
            kind: 'trend',
            id,
            title,
            labels: rows.map((d: any) => String(d.name)),
            series: keys.slice(0, 4).map((k) => ({ name: humanize(k), data: rows.map((d: any) => Number(d[k]) || 0) })),
          });
        } else {
          const k = keys[0];
          const sorted = [...rows].sort((a: any, b: any) => (Number(b[k]) || 0) - (Number(a[k]) || 0)).slice(0, 12);
          const max = Math.max(1, ...sorted.map((d: any) => Number(d[k]) || 0));
          out.push({
            kind: 'rank',
            id,
            title,
            max,
            rows: sorted.map((d: any) => ({ label: humanize(String(d.name)), value: Number(d[k]) || 0, tone: 'neutral' as Tone, level: '' })),
          });
        }
        break;
      }
      case 'check_document_status': {
        const rows = ((r.results ?? []) as any[]).map((x) => ({
          label: humanize(String(x.document_type)),
          state: (x.state ?? 'none') as DocStatusState,
          tone: STATE_TONE[(x.state ?? 'none') as DocStatusState] ?? 'neutral',
          detail: situationDetail(x),
          requiredBy: Array.isArray(x.required_by) ? x.required_by.map(String) : [],
        }));
        if (!rows.length) break;
        const supplier = r.supplier?.name as string | undefined;
        out.push({
          kind: 'docstatus',
          id,
          title: supplier ? `What ${supplier} already has` : 'Document status',
          subtitle: rows.length === 1 ? docStateLabel(rows[0].state) : `${rows.length} documents checked`,
          supplier,
          rows,
        });
        break;
      }
      case 'send_request_reminder': {
        if (!r.requires_confirmation || !Array.isArray(r.items)) break;
        out.push({
          kind: 'docstatus',
          id,
          title: `Reminder to ${r.supplier?.name ?? 'the supplier'}`,
          subtitle: `${r.recipient_count} contact${r.recipient_count === 1 ? '' : 's'} · not sent yet`,
          supplier: r.supplier?.name,
          rows: (r.items as any[]).map((it) => ({
            label: humanize(String(it.document_type)),
            state: 'requested' as DocStatusState,
            tone: 'warn' as Tone,
            detail: situationDetail({ state: 'requested', open_request: { requested_on: it.requested_on, due_date: it.due_date, days_overdue: it.days_overdue } }),
            requiredBy: [],
          })),
        });
        break;
      }
      case 'get_frameworks': {
        const active = (r.active ?? []) as FrameworkRow[];
        const suggested = (r.suggested ?? []) as FrameworkSuggestion[];
        if (!active.length && !suggested.length) break;
        const supplier = r.supplier?.name as string | undefined;
        out.push({
          kind: 'frameworks',
          id,
          title: supplier ? `${possessive(supplier)} frameworks` : 'Your frameworks',
          subtitle: `${active.length} active${suggested.length ? ` · ${suggested.length} suggested` : ''}`,
          supplier,
          active: active.slice(0, 8),
          suggested: suggested.slice(0, 4),
        });
        break;
      }
      case 'activate_framework': {
        if (!r.requires_confirmation || !Array.isArray(r.evidence)) break;
        const items = (r.evidence as { name: string; on_file?: boolean }[]).map((e) => ({ label: e.name, ok: !!e.on_file }));
        if (!items.length) break;
        out.push({
          kind: 'checklist',
          id,
          title: `${r.framework?.code ?? 'Framework'} · what it asks for`,
          subtitle: `For ${r.target_label ?? 'the selected suppliers'}${r.request_count ? ` · ${r.request_count} request${r.request_count === 1 ? '' : 's'} on confirm` : ''}`,
          supplier: r.single_supplier_name ?? undefined,
          done: items.filter((x) => x.ok).length,
          total: items.length,
          items,
        });
        break;
      }
      case 'research_compliance_requirements': {
        const sources = ((r.sources ?? []) as { title?: string; url?: string }[])
          .filter((x) => typeof x.url === 'string' && /^https?:\/\//.test(x.url))
          .slice(0, 8)
          .map((x) => {
            let host = '';
            try { host = new URL(x.url as string).hostname.replace(/^www\./, ''); } catch { /* keep blank */ }
            return { title: String(x.title || host || x.url), url: String(x.url), host };
          });
        const findings = ((r.documents ?? []) as any[])
          .filter((d) => d && d.name)
          .slice(0, 8)
          .map((d) => ({ name: String(d.name), detail: d.why ? String(d.why) : undefined, authority: d.authority ? String(d.authority) : undefined }));
        if (!r.summary && !findings.length) break;
        out.push({
          kind: 'research',
          id,
          title: r.topic ? `Research · ${String(r.topic).slice(0, 70)}` : 'Research',
          subtitle: `${sources.length} source${sources.length === 1 ? '' : 's'} · searched ${r.searched_at ? String(r.searched_at).slice(0, 10) : 'today'}`,
          summary: String(r.summary ?? ''),
          findings,
          sources,
        });
        break;
      }
      case 'draft_document_template': {
        const d = r.draft;
        if (!d || !Array.isArray(d.sections)) break;
        const sections = (d.sections as { heading: string; fields: { label: string }[] | string[] }[]).map((sec) => ({
          heading: String(sec.heading),
          fields: (sec.fields ?? []).map((f: any) => String(typeof f === 'string' ? f : f.label)),
        }));
        out.push({
          kind: 'template',
          id,
          title: String(d.title || 'Document template'),
          subtitle: r.requires_confirmation ? 'Draft · not saved yet' : 'Saved to your template library',
          status: r.requires_confirmation ? 'draft' : 'saved',
          documentType: humanize(String(d.document_type || '')),
          sections,
          fieldCount: sections.reduce((n, sec) => n + sec.fields.length, 0),
        });
        break;
      }
      case 'get_document_timeseries': {
        const labels = (r.labels ?? []) as string[];
        const series = ((r.series ?? []) as any[]).filter((s) => Array.isArray(s?.data));
        if (labels.length < 2 || series.length === 0) break;
        const names = series.map((s) => String(s.name ?? '').toLowerCase());
        const title =
          names.length === 2 && names.some((n) => n.includes('approv')) && names.some((n) => n.includes('reject'))
            ? 'Approvals and rejections'
            : names.length === 1
              ? `${humanize(names[0] || 'Document')} over time`
              : 'Document activity';
        out.push({
          kind: 'trend',
          id,
          title,
          subtitle: r.window_days ? `Last ${r.window_days} days · by ${r.bucket_size ?? 'day'}` : undefined,
          labels,
          series: series.slice(0, 4).map((s) => ({ name: humanize(String(s.name ?? 'Documents')), data: s.data.map((n: unknown) => Number(n) || 0) })),
        });
        break;
      }

      case 'query_coa_data': {
        const subs = (r.submissions ?? []) as any[];
        if (subs.length === 0) break;
        // The submission that needs the most attention: failed first, then most flags.
        const rank = (s: any) => (s.result === 'fail' ? 2 : s.result === 'partial' ? 1 : 0) * 100 + (s.flags ?? 0);
        const sub = subs.slice().sort((a, b) => rank(b) - rank(a))[0];
        const rows = ((sub.analytes ?? []) as any[]).slice(0, 10).map((a) => {
          const v = parseCoaValue(a.value);
          const max = typeof a.spec_max === 'number' ? a.spec_max : null;
          const fail = a.status === 'fail';
          let ratio: number | null = null;
          if (max && max > 0 && v != null) ratio = v / max;
          else if (max === 0) ratio = fail ? 1.5 : 0;
          return {
            name: a.name,
            display: `${a.value}${a.unit && /\d/.test(String(a.value)) ? ` ${a.unit}` : ''}`,
            ratio: ratio == null ? null : Math.min(ratio, 2),
            limit: max == null ? 'No spec' : max === 0 ? 'Must be absent' : `≤ ${max}${a.unit ? ` ${a.unit}` : ''}`,
            tone: (fail ? 'crit' : a.status === 'pass' ? (ratio != null && ratio > 0.8 ? 'warn' : 'good') : 'warn') as Tone,
            flag: a.flag,
          };
        });
        out.push({
          kind: 'coa',
          id,
          title: `${sub.supplier} · lot ${sub.lot}`,
          subtitle: `${sub.product} · score ${sub.score} · ${String(sub.result).toUpperCase()} · sample COA data`,
          rows,
        });
        break;
      }

      case 'get_missing_required_documents': {
        const total = Number(r.total_required) || 0;
        if (!total) break;
        const missing = new Set<string>((r.missing_documents ?? []) as string[]);
        const required: string[] = Array.isArray(r.required_set?.documents)
          ? r.required_set.documents
          : Array.isArray(r.required_documents)
            ? r.required_documents
            : [];
        const items = required.length
          ? required.map((d) => ({ label: humanize(d), ok: !missing.has(d) }))
          : [...missing].map((d) => ({ label: humanize(d), ok: false }));
        out.push({
          kind: 'checklist',
          id,
          title: `${r.supplier?.name ?? 'Supplier'} · required documents`,
          subtitle: r.required_set?.name ? `Against ${r.required_set.name}` : undefined,
          supplier: r.supplier?.name ?? undefined,
          done: Number(r.total_submitted) || 0,
          total,
          items,
        });
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export function buildActions(runs: ToolRun[], opts: { scopedName?: string | null } = {}): ChatAction[] {
  const out: ChatAction[] = [];
  const add = (a: ChatAction) => {
    if (!out.some((x) => x.id === a.id)) out.push(a);
  };
  const ok = (name: string) => runs.filter((r) => r.name === name && r.result && r.result.success !== false).map((r) => r.result);

  for (const r of ok('get_missing_required_documents')) {
    const name = r.supplier?.name;
    const missing = (r.missing_documents ?? []) as string[];
    if (!name || missing.length === 0) continue;
    add({
      id: 'request-missing',
      label: `Request ${missing.length === 1 ? humanize(missing[0]) : `all ${missing.length} missing`}`,
      style: 'primary',
      icon: 'send',
      prompt: `Request the missing documents from ${name}: ${missing.map(humanize).join(', ')}. Due in 14 days, high priority.`,
    });
    add({
      id: 'email-missing',
      label: `Email ${name}`,
      style: 'secondary',
      icon: 'mail',
      prompt: `Draft a compliance follow-up email to ${name} about the missing documents: ${missing.map(humanize).join(', ')}.`,
    });
  }

  for (const r of ok('rank_supplier_risk')) {
    const rows = ((r.suppliers ?? []) as SupplierRiskRow[]).filter((s) => s.risk_score > 0);
    if (rows.length === 0) continue;
    const top = rows[0];
    add({
      id: 'risk-top-gaps',
      label: `Fix ${possessive(top.supplier_name)} gaps`,
      style: 'primary',
      icon: 'search',
      prompt: `What's missing from ${top.supplier_name}? If anything is, request it.`,
    });
    const names = rows.slice(0, 3).map((s) => s.supplier_name);
    if (names.length > 1) {
      add({
        id: 'risk-email-top',
        label: `Email the top ${names.length}`,
        style: 'secondary',
        icon: 'mail',
        prompt: `Draft compliance follow-up emails to ${list(names)} about their open issues.`,
      });
    }
    add({ id: 'open-suppliers', label: 'Open suppliers', style: 'secondary', icon: 'open', open: { type: 'tab', tab: 'suppliers' } });
  }

  for (const r of ok('query_documents')) {
    const now = Date.now();
    const soon = ((r.documents ?? []) as any[]).filter(
      (d) => d.expiration_date && new Date(d.expiration_date).getTime() <= now + 45 * DAY,
    );
    if (soon.length) {
      const suppliers = [...new Set(soon.map((d) => d.supplier_name).filter(Boolean))] as string[];
      add({
        id: 'request-renewals',
        label: `Request ${soon.length === 1 ? 'the renewal' : `${soon.length} renewals`}`,
        style: 'primary',
        icon: 'send',
        prompt: `Request renewed versions of the documents expiring soon${suppliers.length ? ` from ${list(suppliers, 4)}` : ''}: ${list(soon.map((d) => d.title || humanize(d.document_type || 'document')), 5)}.`,
      });
    }
    add({ id: 'open-documents', label: 'Open documents', style: 'secondary', icon: 'open', open: { type: 'tab', tab: 'documents' } });
  }

  for (const r of [...ok('create_document_request'), ...ok('create_requests_for_missing')]) {
    if (!r.created_count) continue;
    if (r.supplier_name) {
      add({
        id: 'heads-up-email',
        label: `Give ${r.supplier_name} a heads-up`,
        style: 'secondary',
        icon: 'mail',
        prompt: `Draft a short email to ${r.supplier_name} letting them know about the new document request${r.created_count === 1 ? '' : 's'}${r.due_date ? ` due ${r.due_date}` : ''}.`,
      });
    }
    add({ id: 'open-requests', label: 'Track requests', style: 'secondary', icon: 'open', open: { type: 'tab', tab: 'requests' } });
  }

  if (ok('get_compliance_metrics').length) {
    add({ id: 'metrics-drivers', label: 'What is pulling it down?', style: 'secondary', icon: 'chart', prompt: 'Which suppliers are most at risk right now, and why?' });
    add({ id: 'open-compliance', label: 'Open compliance', style: 'secondary', icon: 'open', open: { type: 'tab', tab: 'compliance' } });
  }

  if (ok('query_coa_data').length) {
    add({ id: 'coa-email', label: 'Email the lab results', style: 'secondary', icon: 'mail', prompt: 'Draft an email to the supplier of the failed lot asking for a corrective action and a retest COA.' });
  }

  for (const r of ok('get_frameworks')) {
    const supplier = r.supplier?.name as string | undefined;
    const target = supplier ?? 'all suppliers';
    const ready = ((r.suggested ?? []) as FrameworkSuggestion[]).filter((f) => f.ready);
    const notReady = ((r.suggested ?? []) as FrameworkSuggestion[]).filter((f) => !f.ready);
    if (ready[0]) {
      add({
        id: 'fw-activate',
        label: `Activate ${ready[0].code} for ${supplier ?? 'all suppliers'}`,
        style: 'primary',
        icon: 'send',
        prompt: `Activate the ${ready[0].code} framework for ${target}.`,
      });
    }
    const gappy = ((r.active ?? []) as FrameworkRow[]).find((f) => f.gaps > 0);
    if (gappy && supplier) {
      add({
        id: 'fw-gaps',
        label: `Request missing ${gappy.code} evidence`,
        style: 'primary',
        icon: 'send',
        prompt: `Request the missing ${gappy.code} evidence from ${supplier}. Due in 14 days, high priority.`,
      });
    }
    if (notReady[0]) {
      add({
        id: 'fw-research',
        label: `Research ${notReady[0].code} requirements`,
        style: 'secondary',
        icon: 'search',
        prompt: `Research what documents ${notReady[0].name} requires from suppliers, with sources.`,
      });
    }
    add({ id: 'open-frameworks', label: 'Open frameworks', style: 'secondary', icon: 'open', open: { type: 'tab', tab: 'frameworks' } });
  }

  for (const r of ok('research_compliance_requirements')) {
    const first = ((r.documents ?? []) as any[]).find((d) => d?.name);
    if (first) {
      add({
        id: 'research-template',
        label: `Draft a ${String(first.name).slice(0, 40)} template`,
        style: 'primary',
        icon: 'doc',
        prompt: `Check whether we have a template for "${first.name}". If not, draft one using this research.`,
      });
    }
  }

  for (const r of ok('check_document_status')) {
    const supplier = String(r.supplier?.name ?? 'the supplier');
    const results = (r.results ?? []) as any[];
    const by = (st: string[]) => results.filter((x) => st.includes(x.state)).map((x) => String(x.document_type));
    const none = by(['none', 'rejected']);
    const open = by(['requested']);
    const renew = by(['expiring', 'expired']);
    const current = by(['approved']);
    const review = by(['in_review']);
    if (none.length) {
      const formTpl = results.find((x) => none.includes(x.document_type) && x.template);
      add({
        id: 'ds-request',
        label: `Request ${none.length === 1 ? humanize(none[0]) : `${none.length} documents`}`.slice(0, 48),
        style: 'primary',
        icon: 'send',
        prompt: `Request ${none.join(', ')} from ${supplier}, due in 14 days${formTpl ? `, using the "${formTpl.template.name}" template` : ''}.`,
      });
    }
    if (open.length) {
      add({ id: 'ds-remind', label: `Remind ${supplier}`.slice(0, 48), style: none.length ? 'secondary' : 'primary', icon: 'mail', prompt: `Remind ${supplier} about the open request for ${open.join(', ')}.` });
    }
    if (renew.length) {
      add({ id: 'ds-renew', label: `Request renewal`, style: none.length || open.length ? 'secondary' : 'primary', icon: 'send', prompt: `Request a renewed ${renew.join(', ')} from ${supplier} as a new version on top of the current one.` });
    }
    if (current.length) {
      add({ id: 'ds-newver', label: 'Request a new version anyway', style: 'secondary', icon: 'send', prompt: `I still want a new version of ${current.join(', ')} from ${supplier}. Request it on top of the approved one.` });
    }
    if (review.length) add({ id: 'ds-review', label: 'Review uploads', style: review.length && !none.length && !open.length ? 'primary' : 'secondary', icon: 'open', open: { type: 'tab', tab: 'documents' } });
  }

  for (const r of runs.filter((x) => x.name === 'create_document_request' && x.result?.needs_decision)) {
    const supplier = String(r.result.supplier_name ?? 'the supplier');
    const skipped = (r.result.skipped ?? []) as any[];
    const open = skipped.filter((s) => s.state === 'requested').map((s) => s.document_type);
    const other = skipped.filter((s) => s.state !== 'requested' && s.state !== 'in_review').map((s) => s.document_type);
    if (open.length) add({ id: 'ds-remind', label: `Remind ${supplier}`.slice(0, 48), style: 'primary', icon: 'mail', prompt: `Remind ${supplier} about the open request for ${open.join(', ')}.` });
    if (other.length) add({ id: 'ds-newver', label: 'Request a new version', style: open.length ? 'secondary' : 'primary', icon: 'send', prompt: `Request a new version of ${other.join(', ')} from ${supplier} on top of the current one.` });
  }

  for (const r of ok('check_document_templates')) {
    const missing = ((r.results ?? []) as any[]).filter((x) => !x.template);
    if (missing[0]) {
      add({
        id: 'template-draft',
        label: `Draft a ${humanize(String(missing[0].document_type)).slice(0, 40)} template`,
        style: 'primary',
        icon: 'doc',
        prompt: `Draft a template for ${humanize(String(missing[0].document_type))}.`,
      });
    }
  }

  // The first action is the primary one; keep at most one primary and four in all.
  let primarySeen = false;
  return out
    .sort((a, b) => (a.style === b.style ? 0 : a.style === 'primary' ? -1 : 1))
    .map((a) => {
      if (a.style !== 'primary') return a;
      if (primarySeen) return { ...a, style: 'secondary' as const };
      primarySeen = true;
      return a;
    })
    .slice(0, 4);
}

const CONFIRMABLE: Record<string, string> = {
  create_document_request: 'Create this request?',
  create_requests_for_missing: 'Create these requests?',
  draft_compliance_email: 'Send these emails?',
  draft_generic_email: 'Send this email?',
  confirm_send_email: 'Send this email?',
  send_notification: 'Send this notification?',
};

/** A Yes / Not now bar when the answer is waiting on the user to approve a write. */
export function buildConfirm(pending: PendingActionLike | null | undefined, runs: ToolRun[]): ChatConfirm | undefined {
  const draft = runs.find((r) => r.name === 'draft_generic_email' && r.result?.requires_confirmation);
  if (draft) return { label: 'Send this email?', yes: 'Yes, send it', no: 'Not now' };
  const activation = runs.find((r) => r.name === 'activate_framework' && r.result?.requires_confirmation);
  if (activation) {
    const res = activation.result;
    return { label: `Activate ${res.framework?.code ?? 'this framework'} for ${res.target_label ?? 'these suppliers'}?`, yes: 'Yes, activate', no: 'Not now' };
  }
  const reminder = runs.find((r) => r.name === 'send_request_reminder' && r.result?.requires_confirmation);
  if (reminder) return { label: `Send this reminder to ${reminder.result.supplier?.name ?? 'the supplier'}?`, yes: 'Yes, send it', no: 'Not now' };
  const template = runs.find((r) => r.name === 'draft_document_template' && r.result?.requires_confirmation);
  if (template) return { label: 'Save this template to your library?', yes: 'Yes, save it', no: 'Not now' };
  if (!pending?.awaitingConfirmation || !pending.type) return undefined;
  const label = CONFIRMABLE[pending.type];
  if (!label) return undefined;
  return { label, yes: 'Yes, go ahead', no: 'Not now' };
}
