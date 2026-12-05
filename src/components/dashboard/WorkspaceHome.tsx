import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, Plus } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { RISK_DIMENSION_LABELS, type RiskDimension } from '@/features/supplier-risk/templates';
import { useBuyerDashboardData, type ActionItem, type ExpiringItem } from './useBuyerDashboardData';
import { useBuyerAiSummary } from './useBuyerAiSummary';

/**
 * Home for the refreshed workspace (workspace_v3).
 *
 * One rule runs through it: every count on the page comes from the same list.
 * "Waiting for you" is overdue requests + documents awaiting review + documents
 * expiring within 30 days, and the briefing, the nav badge and the header all
 * read that list, so the page can no longer say "0 need action" next to
 * "9 overdue".
 */

type Tone = 'bad' | 'warn' | 'ok' | 'mute';

interface Props {
  buyerId: string;
  branchId: string | null;
  onTabChange: (tab: string) => void;
  onNewRequest: () => void;
}

type WaitItem =
  | { kind: 'overdue'; key: string; item: ActionItem }
  | { kind: 'review'; key: string; item: ActionItem }
  | { kind: 'expiring'; key: string; item: ExpiringItem };

const askCompass = (prompt: string) => window.dispatchEvent(new CustomEvent('compass:ask', { detail: { prompt } }));

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';

const daysAgo = (iso: string | null) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)) : 0);

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/* -------- since your last visit -------- */

interface Since {
  label: string;
  uploads: number;
  approved: number;
  requested: number;
}

function useSinceLastVisit(buyerId: string, branchId: string | null): Since | null {
  const storageKey = `ws3_last_visit:${buyerId}`;
  // Read once per mount: the previous visit, not the one we are on.
  const sinceRef = useRef<{ iso: string; first: boolean } | null>(null);
  if (!sinceRef.current) {
    let prev: string | null = null;
    try { prev = localStorage.getItem(storageKey); } catch { /* private mode */ }
    sinceRef.current = prev
      ? { iso: prev, first: false }
      : { iso: new Date(Date.now() - 7 * 86_400_000).toISOString(), first: true };
  }
  const [since, setSince] = useState<Since | null>(null);

  useEffect(() => {
    let active = true;
    const { iso, first } = sinceRef.current!;
    (async () => {
      let up = supabase
        .from('document_uploads')
        .select('id, document_requests!inner(buyer_id, branch_id)', { count: 'exact', head: true })
        .eq('document_requests.buyer_id', buyerId)
        .gte('created_at', iso);
      let ok = supabase
        .from('document_requests')
        .select('id', { count: 'exact', head: true })
        .eq('buyer_id', buyerId)
        .eq('status', 'approved')
        .gte('updated_at', iso);
      let req = supabase
        .from('document_requests')
        .select('id', { count: 'exact', head: true })
        .eq('buyer_id', buyerId)
        .gte('created_at', iso);
      if (branchId) {
        up = up.eq('document_requests.branch_id', branchId);
        ok = ok.eq('branch_id', branchId);
        req = req.eq('branch_id', branchId);
      }
      const [u, a, r] = await Promise.all([up, ok, req]);
      if (!active) return;
      const hours = (Date.now() - new Date(iso).getTime()) / 3_600_000;
      const label = first
        ? 'This week'
        : hours < 24
          ? 'Since earlier today'
          : `Since your last visit, ${fmtDate(iso)}`;
      setSince({ label, uploads: u.count ?? 0, approved: a.count ?? 0, requested: r.count ?? 0 });
    })().catch(() => active && setSince(null));
    return () => {
      active = false;
    };
  }, [buyerId, branchId]);

  // This visit counts once you have been on Home for a moment.
  useEffect(() => {
    const t = window.setTimeout(() => {
      try { localStorage.setItem(storageKey, new Date().toISOString()); } catch { /* private mode */ }
    }, 4000);
    return () => window.clearTimeout(t);
  }, [storageKey]);

  return since;
}

/* -------- why a supplier's risk is high -------- */

function useRiskReasons(buyerId: string, supplierIds: string[]) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const idsKey = supplierIds.join(',');
  useEffect(() => {
    if (!supplierIds.length) return;
    let active = true;
    (async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const client = supabase as any;
      const { data } = await client
        .from('supplier_risk_scores')
        .select('supplier_id, dimension_scores, calculated_at')
        .eq('buyer_id', buyerId)
        .in('supplier_id', supplierIds)
        .order('calculated_at', { ascending: false });
      if (!active) return;
      const out: Record<string, string> = {};
      for (const row of (data ?? []) as { supplier_id: string; dimension_scores: Record<string, number> | null }[]) {
        if (out[row.supplier_id] !== undefined) continue;
        const top = Object.entries(row.dimension_scores ?? {})
          .filter(([, v]) => typeof v === 'number' && v > 0)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 2)
          .map(([k]) => RISK_DIMENSION_LABELS[k as RiskDimension] ?? k.replace(/_/g, ' '));
        out[row.supplier_id] = top.length ? `Driven by ${top.join(' and ').toLowerCase()}` : '';
      }
      setReasons(out);
    })().catch(() => undefined);
    return () => {
      active = false;
    };
    // idsKey stands in for the array
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyerId, idsKey]);
  return reasons;
}

/* -------- page -------- */

export function WorkspaceHome({ buyerId, branchId, onTabChange, onNewRequest }: Props) {
  const { profile } = useAuth();
  const d = useBuyerDashboardData(buyerId, branchId);
  const ai = useBuyerAiSummary(buyerId);
  const since = useSinceLastVisit(buyerId, branchId);

  const firstName = (profile?.full_name || '').split(/\s+/)[0] || '';
  const expiringSoon = useMemo(() => d.expiringItems.filter((e) => e.daysLeft <= 30), [d.expiringItems]);

  const waiting: WaitItem[] = useMemo(
    () => [
      ...d.overdue.map((item) => ({ kind: 'overdue' as const, key: `o-${item.id}`, item })),
      ...d.awaitingReview.map((item) => ({ kind: 'review' as const, key: `r-${item.id}`, item })),
      ...expiringSoon.map((item) => ({ kind: 'expiring' as const, key: `e-${item.id}`, item })),
    ],
    [d.overdue, d.awaitingReview, expiringSoon],
  );

  const topRisk = d.riskHotspots.slice(0, 5);
  const reasons = useRiskReasons(
    buyerId,
    topRisk.map((h) => h.supplierId),
  );

  const openDocuments = (requestId?: string) => {
    if (requestId) sessionStorage.setItem('highlight_document_request_id', requestId);
    onTabChange('documents');
  };

  /* briefing: at most three, most urgent first, each with one action */
  const briefing = useMemo(() => {
    const out: { tone: Tone; title: string; detail: string; act: () => void }[] = [];
    if (d.overdue.length) {
      const oldest = [...d.overdue].sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))[0];
      out.push({
        tone: 'bad',
        title: `${plural(d.overdue.length, 'request')} ${d.overdue.length === 1 ? 'is' : 'are'} overdue`,
        detail: `Oldest: ${oldest.title} from ${oldest.supplierName}, due ${fmtDate(oldest.dueDate)}.`,
        act: () => askCompass(`Show my ${d.overdue.length} overdue document requests and tell me who to remind first.`),
      });
    }
    if (d.awaitingReview.length) {
      const first = d.awaitingReview[0];
      out.push({
        tone: 'warn',
        title: `${plural(d.awaitingReview.length, 'document')} waiting for your review`,
        detail: `${first.title} from ${first.supplierName}${d.awaitingReview.length > 1 ? ` and ${d.awaitingReview.length - 1} more` : ''}.`,
        act: () => openDocuments(first.id),
      });
    }
    if (expiringSoon.length) {
      const soonest = expiringSoon[0];
      out.push({
        tone: 'warn',
        title: `${plural(expiringSoon.length, 'document')} expire${expiringSoon.length === 1 ? 's' : ''} within 30 days`,
        detail: `${soonest.documentName} from ${soonest.supplierName} expires ${fmtDate(soonest.expiresOn)}.`,
        act: () => askCompass('Which documents expire in the next 30 days, and which should I request renewals for?'),
      });
    }
    const mover = d.riskHotspots.filter((h) => (h.delta ?? 0) > 0).sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0))[0];
    if (mover) {
      out.push({
        tone: 'mute',
        title: `${mover.supplierName}'s risk rose ${mover.delta} points`,
        detail: `Now ${mover.score} (${mover.level.toLowerCase()}).`,
        act: () => askCompass(`Why did ${mover.supplierName}'s risk score go up?`),
      });
    }
    return out.slice(0, 3);
    // openDocuments only closes over onTabChange
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.overdue, d.awaitingReview, expiringSoon, d.riskHotspots]);

  const headline = d.loading
    ? 'Reading your workspace…'
    : waiting.length === 0
      ? 'Nothing is waiting on you.'
      : `${plural(waiting.length, 'thing')} ${waiting.length === 1 ? 'needs' : 'need'} you.`;

  /* approvals: request outcomes by month */
  const trendTotals = d.trend.reduce(
    (t, m) => ({ approved: t.approved + m.approved, submitted: t.submitted + m.submitted, pending: t.pending + m.pending, rejected: t.rejected + m.rejected }),
    { approved: 0, submitted: 0, pending: 0, rejected: 0 },
  );
  const monthMax = Math.max(1, ...d.trend.map((m) => m.approved + m.submitted + m.pending + m.rejected));

  /* evidence health: approved documents by time to expiry */
  const exp0 = d.expiring.find((e) => e.bucket === '0-30 days')?.value ?? 0;
  const exp31 = d.expiring.find((e) => e.bucket === '31-60 days')?.value ?? 0;
  const exp61 = d.expiring.find((e) => e.bucket === '61-90 days')?.value ?? 0;
  const current = Math.max(0, d.approvedTotal - exp0 - exp31 - exp61);
  const evidence = [
    { label: 'Current', value: current, cls: 'c-ok' },
    { label: '61–90 days', value: exp61, cls: 'c-sub' },
    { label: '31–60 days', value: exp31, cls: 'c-warn' },
    { label: 'Under 30 days', value: exp0, cls: 'c-bad' },
  ];
  const evidenceTotal = evidence.reduce((s, e) => s + e.value, 0);

  const [first, ...rest] = waiting;

  return (
    <div className="animate-fade-in">
      <div className="ws-greet">
        <div>
          <div className="ws-mono">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
          <h1>
            {greeting()}
            {firstName ? `, ${firstName}` : ''}
          </h1>
        </div>
        <div className="ws-greet-r">
          <span className="ws-run">
            <i aria-hidden="true" />
            {plural(d.connectedSuppliers, 'connected supplier')}
          </span>
          <button type="button" className="ws-btn ink" onClick={onNewRequest}>
            <Plus /> New request
          </button>
        </div>
      </div>

      <div className="ws-home">
        {/* briefing */}
        <section className="ws-card ws-dark" aria-label="Briefing">
          <div className="ws-brief">
            <div className="ws-agent">
              <img src="/brand/compliance-compass-on-dark.svg" alt="" aria-hidden="true" />
              <span className="ws-mono">Compass briefing</span>
            </div>
            <h2>{headline}</h2>
            {briefing.length > 0 ? (
              <ul className="ws-bri">
                {briefing.map((b, i) => (
                  <li key={b.title} className={b.tone}>
                    <button type="button" onClick={b.act}>
                      <span className="n">{i + 1}</span>
                      <span>
                        <b>{b.title}</b>
                        <small>{b.detail}</small>
                      </span>
                      <ArrowRight />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              !d.loading && (
                <ul className="ws-bri">
                  <li className="ok">
                    <button type="button" onClick={() => askCompass('What should I look at next to stay ahead on compliance?')}>
                      <span className="n">✓</span>
                      <span>
                        <b>No overdue requests, reviews or near expiries</b>
                        <small>Ask Compass what to get ahead on.</small>
                      </span>
                      <ArrowRight />
                    </button>
                  </li>
                </ul>
              )
            )}
            <div className="ws-big">
              <b className="ws-num">{d.complianceScore}%</b>
              <span>
                {d.scoreDelta !== null && (
                  <span className="ws-mintpill">
                    {d.scoreDelta >= 0 ? '+' : ''}
                    {d.scoreDelta} pts this month
                  </span>
                )}
                <span className="ws-cap">
                  {d.approvedTotal} of {d.requestTotal} requests approved in the last 6 months
                </span>
              </span>
            </div>
          </div>

          <div className="ws-side">
            <div>
              <h5>{since?.label ?? 'Since your last visit'}</h5>
              <div className="ws-since">
                <div>
                  <b className="ws-num">{since?.uploads ?? '–'}</b>
                  <span>documents in</span>
                </div>
                <div>
                  <b className="ws-num">{since?.approved ?? '–'}</b>
                  <span>approved</span>
                </div>
                <div>
                  <b className="ws-num">{since?.requested ?? '–'}</b>
                  <span>new requests</span>
                </div>
              </div>
            </div>
            {ai.bullets.length > 0 ? (
              <div style={{ minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                <h5>Compass noticed</h5>
                <ul className="ws-noticed">
                  {ai.bullets.slice(0, 3).map((b) => (
                    <li key={b.text} className={b.tone}>
                      <i aria-hidden="true" />
                      <span>{b.text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div>
                <h5>Requests, last 6 months</h5>
                <div className="ws-stack" role="img" aria-label="Request status split">
                  {[
                    ['c-ok', trendTotals.approved],
                    ['c-sub', trendTotals.submitted],
                    ['c-pend', trendTotals.pending],
                    ['c-bad', trendTotals.rejected],
                  ]
                    .filter(([, v]) => (v as number) > 0)
                    .map(([cls, v]) => (
                      <i key={cls as string} className={cls as string} style={{ flex: v as number }} />
                    ))}
                </div>
              </div>
            )}
            <div style={{ marginTop: 'auto' }}>
              <div className="ws-stack-leg">
                <span><i className="c-ok" /> <b className="ws-num">{trendTotals.approved}</b> approved</span>
                <span><i className="c-sub" /> <b className="ws-num">{trendTotals.submitted}</b> in review</span>
                <span><i className="c-pend" /> <b className="ws-num">{trendTotals.pending}</b> open</span>
                <span><i className="c-bad" /> <b className="ws-num">{trendTotals.rejected}</b> rejected</span>
              </div>
            </div>
          </div>
        </section>

        {/* waiting for you */}
        <section className="ws-card ws-wait" aria-label="Waiting for you">
          <div className="ws-ch">
            <div>
              <h3>Waiting for you</h3>
              <p>
                {d.loading
                  ? 'Loading…'
                  : `${d.overdue.length} overdue · ${d.awaitingReview.length} to review · ${expiringSoon.length} expiring`}
              </p>
            </div>
            <span className={`ws-pill ${waiting.length ? (d.overdue.length ? 'bad' : 'warn') : 'ok'}`}>{waiting.length}</span>
          </div>

          <div className="ws-wait-list">
            {!d.loading && !first && <p className="ws-empty">You're clear. New submissions and overdue requests show up here.</p>}
            {first && <WaitCase w={first} openDocuments={openDocuments} />}
            {rest.map((w) => (
              <WaitRow key={w.key} w={w} openDocuments={openDocuments} />
            ))}
          </div>

          <button type="button" className="ws-more" onClick={() => onTabChange('documents')}>
            All open requests <ChevronRight />
          </button>
        </section>

        {/* approval activity */}
        <section className="ws-card" aria-label="Approval activity">
          <div className="ws-ch">
            <div>
              <h3>Approval activity</h3>
              <p>Requests by outcome, by month</p>
            </div>
            <span className="ws-pill mute">{d.approvedThisMonth} this month</span>
          </div>
          {d.hasHistory ? (
            <>
              <div className="ws-bars">
                {d.trend.map((m, i) => {
                  const total = m.approved + m.submitted + m.pending + m.rejected;
                  const label = `${m.month}: ${m.approved} approved, ${m.submitted} in review, ${m.pending} open, ${m.rejected} rejected`;
                  return (
                    <div key={m.key} className="ws-bcol" title={label} aria-label={label} role="img">
                      <div className="ws-bst" style={{ height: `${(total / monthMax) * 100}%`, animationDelay: `${i * 50}ms` }}>
                        {(
                          [
                            ['c-ok', m.approved],
                            ['c-sub', m.submitted],
                            ['c-pend', m.pending],
                            ['c-bad', m.rejected],
                          ] as const
                        )
                          .filter(([, v]) => v > 0)
                          .map(([cls, v]) => (
                            <i key={cls} className={cls} style={{ flex: v }} />
                          ))}
                      </div>
                      <small>{m.month.split(' ')[0]}</small>
                    </div>
                  );
                })}
              </div>
              <div className="ws-leg ws-bfoot">
                <span><i className="c-ok" /> Approved</span>
                <span><i className="c-sub" /> In review</span>
                <span><i className="c-pend" /> Open</span>
                <span><i className="c-bad" /> Rejected</span>
              </div>
            </>
          ) : (
            <p className="ws-empty">{d.loading ? 'Loading…' : 'No requests in the last 6 months yet.'}</p>
          )}
        </section>

        {/* evidence health */}
        <section className="ws-card" aria-label="Evidence health">
          <div className="ws-ch">
            <div>
              <h3>Evidence health</h3>
              <p>Approved documents by time to expiry</p>
            </div>
            {exp0 > 0 ? <span className="ws-pill bad">{exp0} under 30d</span> : <span className="ws-pill ok">Current</span>}
          </div>
          {evidenceTotal > 0 ? (
            <>
              <div className="ws-hbar" role="img" aria-label={evidence.map((e) => `${e.value} ${e.label}`).join(', ')}>
                {evidence
                  .filter((e) => e.value > 0)
                  .map((e) => (
                    <i key={e.label} className={e.cls} style={{ flex: e.value }} title={`${e.value} ${e.label}`} />
                  ))}
              </div>
              <div className="ws-leg">
                {evidence.map((e) => (
                  <span key={e.label}>
                    <i className={e.cls} /> <b className="ws-num">{e.value}</b> {e.label.toLowerCase()}
                  </span>
                ))}
              </div>
              <div className="ws-evi-list">
                {d.expiringItems.slice(0, 6).map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    className="ws-row"
                    onClick={() => askCompass(`Request a new version of ${e.documentName} from ${e.supplierName}; the current one expires ${fmtDate(e.expiresOn)}.`)}
                  >
                    <span className={`ws-dico ${e.daysLeft <= 30 ? '' : 'warn'}`} aria-hidden="true" />
                    <span style={{ minWidth: 0 }}>
                      <b>{e.documentName}</b>
                      <em>{e.supplierName}</em>
                    </span>
                    <span className={`ws-pill ${e.daysLeft <= 30 ? 'bad' : 'warn'}`}>{e.daysLeft}d</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="ws-empty">{d.loading ? 'Loading…' : 'No approved documents with expiry dates yet.'}</p>
          )}
        </section>

        {/* risk */}
        <section className="ws-card" aria-label="Supplier risk">
          <div className="ws-ch">
            <div>
              <h3>Supplier risk</h3>
              <p>Highest scores first, and what drives them</p>
            </div>
            <button type="button" className="ws-more" onClick={() => onTabChange('supplier-risk')}>
              Open <ChevronRight />
            </button>
          </div>
          {d.hasRiskData && topRisk.length ? (
            <div className="ws-risk-list">
              {topRisk.map((h, i) => {
                const tone: Tone = h.level === 'High' ? 'bad' : h.level === 'Medium' ? 'warn' : 'ok';
                return (
                  <button
                    key={h.supplierId}
                    type="button"
                    className="ws-row ws-risk"
                    onClick={() => askCompass(`Why is ${h.supplierName}'s risk score ${h.score}, and what would lower it?`)}
                  >
                    <span className={`ws-ini ${tone}`}>{initials(h.supplierName)}</span>
                    <span style={{ minWidth: 0 }}>
                      <b>{h.supplierName}</b>
                      <em>{reasons[h.supplierId] || `${h.level} risk`}</em>
                    </span>
                    <span className="ws-track" aria-hidden="true">
                      <i className={`c-${tone}`} style={{ width: `${h.score}%`, animationDelay: `${i * 60}ms` }} />
                    </span>
                    <span className="sc ws-num">
                      {h.score}
                      {h.delta ? (
                        <small className={h.delta > 0 ? 'ws-up' : 'ws-dn'} style={{ display: 'block', fontSize: 10.5, fontFamily: 'var(--ws-mono)' }}>
                          {h.delta > 0 ? '▲' : '▼'}
                          {Math.abs(h.delta)}
                        </small>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="ws-empty">{d.loading ? 'Loading…' : 'No risk scores yet. They appear once the risk engine has scored your suppliers.'}</p>
          )}
        </section>
      </div>
    </div>
  );
}

/* -------- waiting list rows -------- */

function describe(w: WaitItem) {
  if (w.kind === 'overdue') {
    const late = daysAgo(w.item.dueDate);
    return { tone: 'bad' as Tone, pill: late ? `${late}d overdue` : 'Overdue', title: w.item.title, supplier: w.item.supplierName, meta: `Due ${fmtDate(w.item.dueDate)}` };
  }
  if (w.kind === 'review') {
    return { tone: 'warn' as Tone, pill: 'Review', title: w.item.title, supplier: w.item.supplierName, meta: 'Submitted, waiting for your decision' };
  }
  return { tone: 'warn' as Tone, pill: `${w.item.daysLeft}d left`, title: w.item.documentName, supplier: w.item.supplierName, meta: `Expires ${fmtDate(w.item.expiresOn)}` };
}

function primary(w: WaitItem, openDocuments: (id?: string) => void) {
  if (w.kind === 'overdue') return () => askCompass(`Remind ${w.item.supplierName} about the "${w.item.title}" request.`);
  if (w.kind === 'review') return () => openDocuments(w.item.id);
  return () => askCompass(`Request a new version of ${w.item.documentName} from ${w.item.supplierName}; the current one expires ${fmtDate(w.item.expiresOn)}.`);
}

function WaitCase({ w, openDocuments }: { w: WaitItem; openDocuments: (id?: string) => void }) {
  const x = describe(w);
  const suggestion =
    w.kind === 'overdue'
      ? 'Compass can check whether a reminder already went out today before sending one.'
      : w.kind === 'review'
        ? 'Compass can summarise the document and flag what to check.'
        : 'Compass adds the new version on top of the current one, so history is kept.';
  return (
    <article className="ws-case">
      <div className="ws-case-top">
        <span className={`ws-pill ${x.tone}`}>{x.pill}</span>
        <span className="ws-mono">{w.kind === 'expiring' ? 'Renewal' : w.kind === 'review' ? 'Submission' : 'Request'}</span>
      </div>
      <h4>{x.title}</h4>
      <p>{x.meta}</p>
      <div className="ws-sup">
        <span className="ws-ini">{initials(x.supplier)}</span>
        {x.supplier}
      </div>
      <div className="ws-sug">
        <img src="/brand/compliance-compass.svg" alt="" aria-hidden="true" />
        {suggestion}
      </div>
      <div className="ws-acts">
        {w.kind === 'overdue' && (
          <>
            <button type="button" className="ws-btn ink sm" onClick={primary(w, openDocuments)}>Remind supplier</button>
            <button type="button" className="ws-btn line sm" onClick={() => openDocuments(w.item.id)}>Open request</button>
          </>
        )}
        {w.kind === 'review' && (
          <>
            <button type="button" className="ws-btn ink sm" onClick={primary(w, openDocuments)}>Review</button>
            <button
              type="button"
              className="ws-btn line sm"
              onClick={() => askCompass(`Summarise the "${w.item.title}" submission from ${w.item.supplierName} before I review it.`)}
            >
              Ask Compass
            </button>
          </>
        )}
        {w.kind === 'expiring' && (
          <button type="button" className="ws-btn ink sm" onClick={primary(w, openDocuments)}>Request renewal</button>
        )}
      </div>
    </article>
  );
}

function WaitRow({ w, openDocuments }: { w: WaitItem; openDocuments: (id?: string) => void }) {
  const x = describe(w);
  return (
    <button type="button" className="ws-row" onClick={primary(w, openDocuments)}>
      <span className={`ws-dico ${x.tone === 'bad' ? '' : 'warn'}`} aria-hidden="true" />
      <span style={{ minWidth: 0 }}>
        <b>{x.title}</b>
        <em>{x.supplier}</em>
      </span>
      <span className={`ws-pill ${x.tone}`}>{x.pill}</span>
    </button>
  );
}

export default WorkspaceHome;
