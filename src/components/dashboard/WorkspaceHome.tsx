import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { RISK_DIMENSION_LABELS, type RiskDimension, type RiskLevel } from '@/features/supplier-risk/templates';
import { useBuyerDashboardData, type ActionItem, type ExpiringItem } from './useBuyerDashboardData';

/**
 * Home for the refreshed workspace (workspace_v3), ported from the sample
 * workspace's home() in recovered-site/v3/app.js: greeting, a dark briefing
 * card with a map of every requested document, Waiting for you, approval
 * activity, evidence health and supplier risk. All figures are the buyer's.
 *
 * One list drives every count: "Waiting for you" = overdue requests +
 * submissions awaiting review + approved documents expiring within 30 days.
 * The briefing headline and the card header both read it, so the page can no
 * longer say "0 need action" next to "9 overdue".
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
const daysSince = (iso: string | null) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)) : 0);
const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

/* icons from app.js (svgI / goI / sparkI) */
const GoI = () => (
  <svg className="go" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
);
const ArrowI = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);
const PlusI = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);
const SparkI = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" style={{ width: 14, height: 14 }} aria-hidden="true">
    <path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z" />
  </svg>
);
const TickI = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" style={{ width: 12, height: 12 }} aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

/* ---------------- document map (app.js MAP) ---------------- */

const CX = 230;
const CY = 200;
/** inner → outer: [inner radius, outer radius, label] */
const BANDS: [number, number, string][] = [
  [78, 108, 'HIGH RISK'],
  [120, 150, 'MEDIUM'],
  [162, 192, 'LOW · UNSCORED'],
];
const bandOf = (level: RiskLevel | undefined) => (level === 'High' ? 0 : level === 'Medium' ? 1 : 2);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type DotKind = 'g' | 'p' | 'a' | 'r';
const DOT_STYLE: Record<DotKind, [string, number]> = {
  g: ['rgba(45,189,142,.8)', 2.7],
  p: ['rgba(242,244,241,.3)', 2.3],
  a: ['#D98A1F', 2.9],
  r: ['#e0664f', 3.5],
};

interface MapRequest {
  id: string;
  status: string;
  due_date: string | null;
  supplier_id: string | null;
}

/** Every request in the window as a dot: on its supplier's risk ring, coloured by state. */
function useRequestMap(buyerId: string, branchId: string | null) {
  const [rows, setRows] = useState<MapRequest[] | null>(null);
  useEffect(() => {
    let active = true;
    const now = new Date();
    const since = new Date(now.getFullYear(), now.getMonth() - 5, 1).toISOString();
    let q = supabase.from('document_requests').select('id, status, due_date, supplier_id').eq('buyer_id', buyerId).gte('created_at', since);
    if (branchId) q = q.eq('branch_id', branchId);
    q.then(({ data }) => {
      if (active) setRows((data ?? []) as MapRequest[]);
    });
    return () => {
      active = false;
    };
  }, [buyerId, branchId]);
  return rows;
}

const SPECIAL_ANGLES: [number, 'l' | 'r'][] = [
  [205, 'l'],
  [-64, 'r'],
  [58, 'r'],
];

interface Callout {
  key: string;
  band: number;
  color: string;
  label: string;
  note: string;
  noteTone?: 'r';
  act: () => void;
}

function DocumentMap({ rows, levelBySupplier, callouts }: { rows: MapRequest[]; levelBySupplier: Map<string, RiskLevel>; callouts: Callout[] }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const now = Date.now();

  const { dots, spots } = useMemo(() => {
    const byBand: DotKind[][] = [[], [], []];
    for (const r of rows) {
      const kind: DotKind =
        r.status === 'approved'
          ? 'g'
          : r.status === 'submitted'
            ? 'a'
            : r.status === 'rejected' || (r.status === 'pending' && r.due_date && new Date(r.due_date).getTime() < now)
              ? 'r'
              : 'p';
      byBand[bandOf(r.supplier_id ? levelBySupplier.get(r.supplier_id) : undefined)].push(kind);
    }
    const rand = rng(11);
    const out: { x: number; y: number; r: number; fill: string; delay: number }[] = [];
    byBand.forEach((kinds, bi) => {
      // shuffle so states mix around the ring, as in the sample
      for (let i = kinds.length - 1; i > 0; i--) {
        const j = (rand() * (i + 1)) | 0;
        [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
      }
      const [a, b] = BANDS[bi];
      const shrink = kinds.length > 90 ? 0.7 : 1;
      kinds.forEach((k, i) => {
        const ang = (i / kinds.length) * Math.PI * 2 + rand() * 0.14 + bi;
        const rr = a + 4 + rand() * (b - a - 8);
        out.push({
          x: CX + Math.cos(ang) * rr,
          y: CY + Math.sin(ang) * rr,
          r: DOT_STYLE[k][1] * shrink,
          fill: DOT_STYLE[k][0],
          delay: 0.2 + (i % 40) * 0.02 + rand() * 0.45,
        });
      });
    });
    const sp = callouts.map((c, i) => {
      const [deg] = SPECIAL_ANGLES[i];
      const [a, b] = BANDS[c.band];
      const rr = (a + b) / 2;
      const ang = (deg * Math.PI) / 180;
      return { x: CX + Math.cos(ang) * rr, y: CY + Math.sin(ang) * rr };
    });
    return { dots: out, spots: sp };
    // `now` only classifies overdue; recomputing on each render is not wanted
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, levelBySupplier, callouts]);

  // placeCalls() from app.js: keep each callout beside its dot, flipping side
  // (or dropping below) when it would leave the card.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const place = () => {
      const W = box.clientWidth;
      const H = box.clientHeight;
      const s = Math.min(W / 460, H / 416);
      const ox = (W - 460 * s) / 2;
      const oy = (H - 416 * s) / 2 + 16 * s;
      box.querySelectorAll<HTMLElement>('.ws-call').forEach((c, i) => {
        const spot = spots[i];
        if (!spot) return;
        const px = spot.x * s + ox;
        const py = spot.y * s + oy;
        const cw = c.offsetWidth + 20;
        let side = SPECIAL_ANGLES[i][1] as 'l' | 'r' | 'b';
        const slack = W > 480 ? 70 : 8;
        if (side === 'r' && px + cw > W + 8) side = px - cw > -slack ? 'l' : 'b';
        else if (side === 'l' && px - cw < -slack) side = px + cw < W + 8 ? 'r' : 'b';
        c.dataset.side = side;
        // Too narrow (Compass docked on a laptop): the labels would pile up.
        // The briefing list names the same three things, so keep only the dots.
        c.style.visibility = W < 360 ? 'hidden' : '';
        c.style.left = `${side === 'b' ? Math.min(Math.max(px, cw / 2 - 10), W - cw / 2 + 10) : px}px`;
        c.style.top = `${side === 'b' ? py + 26 : py}px`;
      });
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    ro?.observe(box);
    document.fonts?.ready.then(place).catch(() => undefined);
    return () => ro?.disconnect();
  }, [spots, callouts]);

  return (
    <div className="ws-mapbox" ref={boxRef}>
      <svg className="ws-map" viewBox="0 -16 460 416" role="img" aria-label={`Map of all ${rows.length} requested documents by supplier risk`}>
        {BANDS.map(([a, b, lab], bi) => (
          <g key={lab}>
            <circle className="band" cx={CX} cy={CY} r={(a + b) / 2} strokeWidth={b - a} data-b={bi} />
            <circle className="ring" cx={CX} cy={CY} r={b + 5} />
            <text className="rl" x={CX} y={CY - b - 9} textAnchor="middle">
              {lab}
            </text>
          </g>
        ))}
        {dots.map((d, i) => (
          <circle key={i} className="d" cx={d.x.toFixed(1)} cy={d.y.toFixed(1)} r={d.r} fill={d.fill} style={{ animationDelay: `${d.delay.toFixed(2)}s` }} />
        ))}
        {callouts.map((c, i) => (
          <g key={c.key}>
            <circle className="halo" cx={spots[i].x.toFixed(1)} cy={spots[i].y.toFixed(1)} r={9} stroke={c.color} />
            <circle className="d" cx={spots[i].x.toFixed(1)} cy={spots[i].y.toFixed(1)} r={4} fill={c.color} style={{ animationDelay: '1.1s' }} />
          </g>
        ))}
        <circle className="ctr" cx={CX} cy={CY} r={46} />
        <text className="cn" x={CX} y={CY + 5}>
          {rows.length}
        </text>
        <text className="cl" x={CX} y={CY + 20}>
          {rows.length === 1 ? 'document' : 'documents'}
        </text>
      </svg>
      {callouts.map((c) => (
        <button key={c.key} type="button" className="ws-call" onClick={c.act}>
          <b>{c.label}</b>
          <em className={c.noteTone}>{c.note}</em>
        </button>
      ))}
    </div>
  );
}

/* ---------------- why a supplier's risk is what it is ---------------- */

function useRiskReasons(buyerId: string, supplierIds: string[]) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const idsKey = supplierIds.join(',');
  useEffect(() => {
    if (!supplierIds.length) return;
    let active = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('supplier_risk_scores')
      .select('supplier_id, dimension_scores, calculated_at')
      .eq('buyer_id', buyerId)
      .in('supplier_id', supplierIds)
      .order('calculated_at', { ascending: false })
      .then(({ data }: { data: { supplier_id: string; dimension_scores: Record<string, number> | null }[] | null }) => {
        if (!active) return;
        const out: Record<string, string> = {};
        for (const row of data ?? []) {
          if (out[row.supplier_id] !== undefined) continue;
          const top = Object.entries(row.dimension_scores ?? {})
            .filter(([, v]) => typeof v === 'number' && v > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 2)
            .map(([k]) => RISK_DIMENSION_LABELS[k as RiskDimension] ?? k.replace(/_/g, ' '));
          out[row.supplier_id] = top.join(', ');
        }
        setReasons(out);
      });
    return () => {
      active = false;
    };
    // idsKey stands in for the array
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyerId, idsKey]);
  return reasons;
}

/* ---------------- page ---------------- */

const BAR_COLORS = ['#12A06E', '#9fdcc5', '#b7c3bd', '#C8503B'];

export function WorkspaceHome({ buyerId, branchId, onTabChange, onNewRequest }: Props) {
  const { profile } = useAuth();
  const d = useBuyerDashboardData(buyerId, branchId);
  const mapRows = useRequestMap(buyerId, branchId);

  const firstName = (profile?.full_name || '').split(/\s+/)[0] || '';
  const expiringSoon = useMemo(() => d.expiringItems.filter((e) => e.daysLeft <= 30), [d.expiringItems]);
  const levelBySupplier = useMemo(() => new Map(d.riskHotspots.map((h) => [h.supplierId, h.level])), [d.riskHotspots]);
  const levelByName = useMemo(() => new Map(d.riskHotspots.map((h) => [h.supplierName, h.level])), [d.riskHotspots]);

  const openDocuments = (requestId?: string) => {
    if (requestId) sessionStorage.setItem('highlight_document_request_id', requestId);
    onTabChange('documents');
  };

  const waiting: WaitItem[] = useMemo(
    () => [
      ...[...d.overdue]
        .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
        .map((item) => ({ kind: 'overdue' as const, key: `o-${item.id}`, item })),
      ...d.awaitingReview.map((item) => ({ kind: 'review' as const, key: `r-${item.id}`, item })),
      ...expiringSoon.map((item) => ({ kind: 'expiring' as const, key: `e-${item.id}`, item })),
    ],
    [d.overdue, d.awaitingReview, expiringSoon],
  );

  const oldestOverdue = waiting.find((w) => w.kind === 'overdue') as Extract<WaitItem, { kind: 'overdue' }> | undefined;
  const firstReview = waiting.find((w) => w.kind === 'review') as Extract<WaitItem, { kind: 'review' }> | undefined;
  const soonest = expiringSoon[0] ?? d.expiringItems[0];
  const mover = d.riskHotspots.filter((h) => (h.delta ?? 0) > 0).sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0))[0];

  /* briefing: up to three, most urgent first (app.js briefing()) */
  const briefing = useMemo(() => {
    const out: { tone: Tone; done?: boolean; t: string; s: ReactNode; act: () => void }[] = [];
    if (oldestOverdue) {
      const late = daysSince(oldestOverdue.item.dueDate);
      out.push({
        tone: 'bad',
        t: `${plural(d.overdue.length, 'request')} ${d.overdue.length === 1 ? 'is' : 'are'} overdue`,
        s: (
          <>
            The oldest is <b>{plural(late, 'day')}</b>: {oldestOverdue.item.supplierName}'s {oldestOverdue.item.title}
          </>
        ),
        act: () => askCompass(`Show my ${d.overdue.length} overdue document requests and tell me who to remind first.`),
      });
    }
    if (firstReview) {
      out.push({
        tone: 'warn',
        t: `${plural(d.awaitingReview.length, 'document')} ${d.awaitingReview.length === 1 ? 'needs' : 'need'} your review`,
        s: (
          <>
            {firstReview.item.title} from <b>{firstReview.item.supplierName}</b>
            {d.awaitingReview.length > 1 ? ` and ${d.awaitingReview.length - 1} more` : ''}
          </>
        ),
        act: () => openDocuments(firstReview.item.id),
      });
    }
    if (expiringSoon.length) {
      const e = expiringSoon[0];
      out.push({
        tone: 'warn',
        t: `${plural(expiringSoon.length, 'document')} ${expiringSoon.length === 1 ? 'expires' : 'expire'} within 30 days`,
        s: (
          <>
            {e.documentName} from {e.supplierName} expires in <b>{plural(e.daysLeft, 'day')}</b>
          </>
        ),
        act: () => askCompass('Which documents expire in the next 30 days, and which should I request renewals for?'),
      });
    }
    if (mover) {
      out.push({
        tone: 'mute',
        t: `${mover.supplierName}'s risk is up ${mover.delta}`,
        s: (
          <>
            Now <b>{mover.score}</b>, {mover.level.toLowerCase()} risk
          </>
        ),
        act: () => askCompass(`Why did ${mover.supplierName}'s risk score go up?`),
      });
    }
    if (!out.length && !d.loading) {
      out.push({
        tone: 'ok',
        done: true,
        t: 'No overdue requests, reviews or near expiries',
        s: 'Everything requested is on time or approved',
        act: () => askCompass('What should I get ahead on this week?'),
      });
    }
    return out.slice(0, 3);
    // openDocuments only closes over onTabChange
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oldestOverdue, firstReview, expiringSoon, mover, d.overdue.length, d.awaitingReview.length, d.loading]);

  const headline = d.loading
    ? 'Reading your workspace'
    : waiting.length
      ? `${plural(waiting.length, 'item')} ${waiting.length === 1 ? 'is' : 'are'} waiting on you`
      : 'Nothing is waiting on you';

  /* map callouts: the same three things, pinned to their supplier's ring */
  const callouts: Callout[] = useMemo(() => {
    const out: Callout[] = [];
    if (oldestOverdue) {
      const it = oldestOverdue.item;
      out.push({
        key: 'overdue',
        band: bandOf(levelByName.get(it.supplierName)),
        color: '#e0664f',
        label: it.supplierName,
        note: 'Overdue',
        noteTone: 'r',
        act: () => askCompass(`Remind ${it.supplierName} about the "${it.title}" request.`),
      });
    }
    if (firstReview) {
      const it = firstReview.item;
      out.push({
        key: 'review',
        band: bandOf(levelByName.get(it.supplierName)),
        color: '#D98A1F',
        label: it.supplierName,
        note: 'To review',
        act: () => openDocuments(it.id),
      });
    }
    if (soonest) {
      out.push({
        key: 'expiring',
        band: bandOf(levelByName.get(soonest.supplierName)),
        color: '#D98A1F',
        label: soonest.supplierName,
        note: plural(soonest.daysLeft, 'day'),
        act: () => askCompass(`Request a new version of ${soonest.documentName} from ${soonest.supplierName}; the current one expires ${fmtDate(soonest.expiresOn)}.`),
      });
    }
    return out.slice(0, 3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oldestOverdue, firstReview, soonest, levelByName]);

  /* approvals by month */
  const maxB = Math.max(1, ...d.trend.map((m) => m.approved + m.submitted + m.pending + m.rejected));

  /* evidence health: status split of the same requests */
  const totals = d.trend.reduce(
    (t, m) => ({ approved: t.approved + m.approved, submitted: t.submitted + m.submitted, pending: t.pending + m.pending, rejected: t.rejected + m.rejected }),
    { approved: 0, submitted: 0, pending: 0, rejected: 0 },
  );
  const total = Math.max(1, d.requestTotal);
  const overdueN = d.overdue.length;
  const pendingN = Math.max(0, totals.pending - overdueN);
  const pct = (n: number) => `${((n / total) * 100).toFixed(2)}%`;

  const topRisk = d.riskHotspots.slice(0, 6);
  const reasons = useRiskReasons(buyerId, topRisk.map((h) => h.supplierId));

  const [first, ...rest] = waiting;
  const timeNow = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="ws-page">
      <div className="ws-greet ws-rise">
        <div>
          <p className="ws-mono">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1>
            {greeting()}
            {firstName ? `, ${firstName}` : ''}
          </h1>
        </div>
        <div className="ws-greet-r">
          <span className="ws-run">
            <i aria-hidden="true" />
            {plural(d.connectedSuppliers, 'supplier')} watched
            {d.onboardingCount ? ` · ${d.onboardingCount} onboarding` : ''}
          </span>
          <button type="button" className="ws-btn ink" onClick={onNewRequest}>
            <PlusI />
            New request
          </button>
        </div>
      </div>

      <div className="ws-home">
        {/* ---- briefing ---- */}
        <section className="ws-card ws-dark ws-rise" style={{ ['--i' as string]: 1 }} aria-label="Your briefing">
          <div className="ws-brief">
            <p className="ws-mono ws-agent">
              <img src="/brand/compliance-compass-on-dark.svg" alt="" />
              Your briefing · {timeNow} · Compass
            </p>
            <h2>{headline}</h2>
            <ol className="ws-bri">
              {briefing.map((x, i) => (
                <li key={x.t} style={{ ['--j' as string]: i }}>
                  <button type="button" className={x.tone} onClick={x.act}>
                    <i>{x.done ? <TickI /> : i + 1}</i>
                    <span>
                      <b>{x.t}</b>
                      <small>{x.s}</small>
                    </span>
                    <GoI />
                  </button>
                </li>
              ))}
            </ol>
            <div className="ws-bri-acts">
              <button type="button" className="ws-btn mint sm" onClick={() => askCompass('Brief me on what needs my attention today.')}>
                <SparkI />
                Ask Compass about this
              </button>
              <button type="button" className="ws-btn ghost sm" onClick={() => onTabChange('documents')}>
                Open requests
              </button>
            </div>
            <div className="ws-big">
              <b className="ws-num">{d.complianceScore}%</b>
              <span>
                {d.scoreDelta !== null && d.scoreDelta !== 0 && (
                  <span className={`ws-mintpill${d.scoreDelta < 0 ? ' down' : ''}`}>
                    {d.scoreDelta > 0 ? 'Up' : 'Down'} {Math.abs(d.scoreDelta)} this month
                  </span>
                )}
                <small className="ws-cap">
                  Compliance score · {d.approvedTotal} of {d.requestTotal} approved
                </small>
              </span>
            </div>
          </div>
          {mapRows ? <DocumentMap rows={mapRows} levelBySupplier={levelBySupplier} callouts={callouts} /> : <div className="ws-mapbox" />}
        </section>

        {/* ---- waiting for you ---- */}
        <section className="ws-card ws-wait ws-rise" style={{ ['--i' as string]: 2 }} aria-label="Waiting for you">
          <div className="ws-ch">
            <div>
              <h3>Waiting for you</h3>
              <p>
                {d.loading
                  ? 'Loading'
                  : waiting.length
                    ? [
                        overdueN && `${overdueN} overdue`,
                        d.awaitingReview.length && `${d.awaitingReview.length} to review`,
                        expiringSoon.length && `${expiringSoon.length} expiring`,
                      ]
                        .filter(Boolean)
                        .join(', ')
                    : 'Nothing right now'}
              </p>
            </div>
            <span className={`ws-pill ${overdueN ? 'bad' : waiting.length ? 'warn' : 'ok'}`}>{waiting.length}</span>
          </div>
          {first ? <WaitCase w={first} openDocuments={openDocuments} /> : !d.loading && <p className="ws-empty">New submissions and overdue requests show up here.</p>}
          <ul className="ws-list">
            {rest.map((w) => (
              <WaitRow key={w.key} w={w} openDocuments={openDocuments} />
            ))}
          </ul>
          <button type="button" className="ws-more" onClick={() => onTabChange('documents')}>
            All open requests <ArrowI />
          </button>
        </section>

        {/* ---- approval activity ---- */}
        <section className="ws-card ws-rise" style={{ ['--i' as string]: 3 }} aria-label="Approval activity">
          <div className="ws-ch">
            <div>
              <h3>Approval activity</h3>
              <p>Last 6 months</p>
            </div>
          </div>
          <div className="ws-bars">
            {d.trend.map((m, i) => {
              const parts = [m.approved, m.submitted, m.pending, m.rejected];
              const sum = parts.reduce((a, b) => a + b, 0);
              return (
                <div key={m.key} className="ws-bcol" aria-label={`${m.month}: ${m.approved} approved, ${m.submitted} submitted, ${m.pending} pending, ${m.rejected} rejected`}>
                  <div className="ws-bst" style={{ height: `${((sum / maxB) * 100).toFixed(1)}%`, animationDelay: `${(0.3 + i * 0.07).toFixed(2)}s` }}>
                    {parts.map((n, j) => (n ? <i key={j} style={{ flex: n, background: BAR_COLORS[j] }} /> : null))}
                  </div>
                  <small>{m.month.split(' ')[0]}</small>
                  <span className="ws-tipbox">
                    <b>{m.month}</b> · {m.approved} approved · {m.submitted} submitted · {m.pending} pending · {m.rejected} rejected
                  </span>
                </div>
              );
            })}
          </div>
          <p className="ws-leg ws-bfoot">
            <span><i className="i-g" />Approved</span>
            <span><i className="i-m" />Submitted</span>
            <span><i className="i-p" />Pending</span>
            <span><i className="i-r" />Rejected</span>
          </p>
        </section>

        {/* ---- evidence health ---- */}
        <section className="ws-card ws-evi ws-rise" style={{ ['--i' as string]: 4 }} aria-label="Evidence health">
          <div className="ws-ch">
            <div>
              <h3>Evidence health</h3>
              <p>
                {d.approvedTotal} of {d.requestTotal} approved · {plural(d.expiringItems.length, 'expiring', 'expiring')} in 90 days
              </p>
            </div>
            <button type="button" className="ws-more" onClick={() => onTabChange('documents')}>
              Documents <ArrowI />
            </button>
          </div>
          <div className="ws-hbar" role="img" aria-label={`${totals.approved} approved, ${totals.submitted} in review, ${pendingN} pending, ${overdueN} overdue`}>
            <i className="i-g" style={{ ['--w' as string]: pct(totals.approved) }} />
            <i className="i-a" style={{ ['--w' as string]: pct(totals.submitted) }} />
            <i className="i-p" style={{ ['--w' as string]: pct(pendingN) }} />
            <i className="i-r" style={{ ['--w' as string]: pct(overdueN) }} />
          </div>
          <p className="ws-leg">
            <span><b>{totals.approved}</b> approved</span>
            <span><b>{totals.submitted}</b> in review</span>
            <span><b>{pendingN}</b> pending</span>
            <span><b>{overdueN}</b> overdue</span>
          </p>
          <ul className="ws-list">
            {d.expiringItems.map((e) => (
              <li
                key={e.id}
                className="go"
                onClick={() => askCompass(`Request a new version of ${e.documentName} from ${e.supplierName}; the current one expires ${fmtDate(e.expiresOn)}.`)}
              >
                <span className={`ws-dico ${e.daysLeft <= 30 ? 'a' : 'p'}`} />
                <span>
                  <b>{e.documentName}</b>
                  <em>{e.supplierName}</em>
                </span>
                <span className={`ws-pill ${e.daysLeft <= 30 ? 'warn' : 'mute'}`}>{plural(e.daysLeft, 'day')}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* ---- supplier risk ---- */}
        <section className="ws-card ws-rise" style={{ ['--i' as string]: 5 }} aria-label="Supplier risk">
          <div className="ws-ch">
            <div>
              <h3>Supplier risk</h3>
              <p>{d.hasRiskData ? 'Highest scores, and what drives them' : 'Not scored yet'}</p>
            </div>
            <button type="button" className="ws-more" onClick={() => onTabChange('supplier-risk')}>
              Risk detail <ArrowI />
            </button>
          </div>
          {d.hasRiskData && topRisk.length ? (
            <ul className="ws-list ws-hot">
              {topRisk.map((h) => {
                const tone: Tone = h.level === 'High' ? 'bad' : h.level === 'Medium' ? 'warn' : 'ok';
                const color = tone === 'bad' ? 'var(--red)' : tone === 'warn' ? 'var(--amber)' : 'var(--green)';
                return (
                  <li key={h.supplierId} className="go" onClick={() => askCompass(`Why is ${h.supplierName}'s risk score ${h.score}, and what would lower it?`)}>
                    <span className={`ws-ini ${tone}`}>{initials(h.supplierName)}</span>
                    <span>
                      <b>{h.supplierName}</b>
                      <em>{reasons[h.supplierId] || `${h.level} risk`}</em>
                    </span>
                    <span className="tr">
                      <i style={{ width: `${h.score}%`, background: color }} />
                    </span>
                    <b className="n ws-num">
                      {h.score}
                      {h.delta ? <small className={h.delta > 0 ? 'ws-up' : 'ws-dn'}>{h.delta > 0 ? `+${h.delta}` : h.delta}</small> : null}
                    </b>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="ws-empty">{d.loading ? 'Loading' : 'Scores appear once the risk engine has scored your suppliers.'}</p>
          )}
        </section>
      </div>
    </div>
  );
}

/* ---------------- waiting list ---------------- */

function describe(w: WaitItem) {
  if (w.kind === 'overdue') {
    const late = daysSince(w.item.dueDate);
    return { tone: 'bad' as Tone, ico: '', pill: late ? `${late}d overdue` : 'Overdue', eyebrow: `Due ${fmtDate(w.item.dueDate)}`, title: w.item.title, supplier: w.item.supplierName };
  }
  if (w.kind === 'review') {
    return { tone: 'warn' as Tone, ico: 'a', pill: 'To review', eyebrow: 'Submitted', title: w.item.title, supplier: w.item.supplierName };
  }
  return { tone: 'warn' as Tone, ico: 'a', pill: `${w.item.daysLeft} days`, eyebrow: `Expires ${fmtDate(w.item.expiresOn)}`, title: w.item.documentName, supplier: w.item.supplierName };
}

function primary(w: WaitItem, openDocuments: (id?: string) => void) {
  if (w.kind === 'overdue') return () => askCompass(`Remind ${w.item.supplierName} about the "${w.item.title}" request.`);
  if (w.kind === 'review') return () => openDocuments(w.item.id);
  return () => askCompass(`Request a new version of ${w.item.documentName} from ${w.item.supplierName}; the current one expires ${fmtDate(w.item.expiresOn)}.`);
}

function WaitCase({ w, openDocuments }: { w: WaitItem; openDocuments: (id?: string) => void }) {
  const x = describe(w);
  const sug =
    w.kind === 'overdue'
      ? 'Compass checks whether a reminder already went out today before it sends one.'
      : w.kind === 'review'
        ? 'Compass can summarise the document and flag what to check. You decide.'
        : 'Compass adds the new version on top of the current one, so the history stays.';
  return (
    <div className="ws-case open">
      <p className="ws-due">
        <span className="ws-mono">{x.eyebrow}</span>
        <span className={`ws-pill ${x.tone}`}>{x.pill}</span>
      </p>
      <h4>
        <button type="button" onClick={() => openDocuments(w.kind === 'expiring' ? undefined : w.item.id)}>
          {x.title}
        </button>
      </h4>
      <p className="ws-sup">
        <span className="ws-ini">{initials(x.supplier)}</span>
        {x.supplier}
      </p>
      <p className="ws-sug">
        <img src="/brand/compliance-compass.svg" alt="" />
        {sug}
      </p>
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
            <button type="button" className="ws-btn line sm" onClick={() => askCompass(`Summarise the "${w.item.title}" submission from ${w.item.supplierName} before I review it.`)}>
              Ask Compass
            </button>
          </>
        )}
        {w.kind === 'expiring' && (
          <>
            <button type="button" className="ws-btn ink sm" onClick={primary(w, openDocuments)}>Request renewal</button>
            <button type="button" className="ws-btn sm link" onClick={() => openDocuments()}>Open documents</button>
          </>
        )}
      </div>
    </div>
  );
}

function WaitRow({ w, openDocuments }: { w: WaitItem; openDocuments: (id?: string) => void }) {
  const x = describe(w);
  return (
    <li className="go" onClick={primary(w, openDocuments)}>
      <span className={`ws-dico ${x.ico}`} />
      <span>
        <b>{x.title}</b>
        <em>{x.supplier}</em>
      </span>
      <span className={`ws-pill ${x.tone}`}>{x.pill}</span>
    </li>
  );
}

export default WorkspaceHome;
