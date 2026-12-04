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

export type ChatVisual = TileVisual | RankVisual | RunwayVisual | TrendVisual | CoaVisual | ChecklistVisual;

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

      case 'get_document_timeseries': {
        const labels = (r.labels ?? []) as string[];
        const series = ((r.series ?? []) as any[]).filter((s) => Array.isArray(s?.data));
        if (labels.length < 2 || series.length === 0) break;
        out.push({
          kind: 'trend',
          id,
          title: 'Document activity',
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
    add({ id: 'open-requests', label: 'Track requests', style: 'secondary', icon: 'open', open: { type: 'tab', tab: 'documents' } });
  }

  if (ok('get_compliance_metrics').length) {
    add({ id: 'metrics-drivers', label: 'What is pulling it down?', style: 'secondary', icon: 'chart', prompt: 'Which suppliers are most at risk right now, and why?' });
    add({ id: 'open-compliance', label: 'Open compliance', style: 'secondary', icon: 'open', open: { type: 'tab', tab: 'compliance' } });
  }

  if (ok('query_coa_data').length) {
    add({ id: 'coa-email', label: 'Email the lab results', style: 'secondary', icon: 'mail', prompt: 'Draft an email to the supplier of the failed lot asking for a corrective action and a retest COA.' });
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
  if (!pending?.awaitingConfirmation || !pending.type) return undefined;
  const label = CONFIRMABLE[pending.type];
  if (!label) return undefined;
  return { label, yes: 'Yes, go ahead', no: 'Not now' };
}
