import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  FileSearch,
  FileSignature,
  FlaskConical,
  Gauge,
  Globe,
  Layers,
  ListChecks,
  OctagonAlert,
  Send,
  ShieldAlert,
  Table2,
  TrendingUp,
} from "lucide-react";
import type {
  ChatVisual,
  ChecklistVisual,
  CoaVisual,
  FrameworksVisual,
  ResearchVisual,
  TemplateVisual,
  DocStatusVisual,
  RankVisual,
  RunwayVisual,
  TileVisual,
  Tone,
  TrendVisual,
} from "./types";
import { docStateLabel } from "../../../../supabase/functions/_shared/chat/agentUi";
import "./compass-viz.css";

/* Charts drawn under an answer. Every value comes from the tool results the
   server computed them from; colours carry state only alongside an icon and
   a label, and each card can flip to a plain table. */

const KIND_ICON = {
  tiles: Gauge,
  rank: ShieldAlert,
  runway: CalendarClock,
  trend: TrendingUp,
  coa: FlaskConical,
  checklist: ListChecks,
  frameworks: Layers,
  research: Globe,
  template: FileSignature,
  docstatus: FileSearch,
} as const;

const TONE_LABEL: Record<Tone, string> = { good: "On track", warn: "Watch", crit: "Act now", neutral: "" };

export function ToneIcon({ tone }: { tone: Tone }) {
  if (tone === "good") return <CheckCircle2 className="cv-ti good" aria-hidden />;
  if (tone === "warn") return <AlertTriangle className="cv-ti warn" aria-hidden />;
  if (tone === "crit") return <OctagonAlert className="cv-ti crit" aria-hidden />;
  return null;
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** One hover card per chart, positioned inside the chart box. */
interface Tip {
  x: number;
  y: number;
  body: ReactNode;
}

function TipBox({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <div className="cv-tip" style={{ left: tip.x, top: tip.y }} role="status">
      {tip.body}
    </div>
  );
}

function useTip(boxRef: React.RefObject<HTMLElement>) {
  const [tip, setTip] = useState<Tip | null>(null);
  const show = (e: React.MouseEvent | React.FocusEvent, body: ReactNode) => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box) return;
    const target = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const px = "clientX" in e && e.clientX ? e.clientX : target.left + target.width / 2;
    const x = Math.min(Math.max(px - box.left, 70), box.width - 70);
    setTip({ x, y: target.top - box.top, body });
  };
  return { tip, show, hide: () => setTip(null), set: setTip };
}

/* ---------------- table view ---------------- */

function tableOf(v: ChatVisual): { head: string[]; rows: (string | number)[][] } {
  switch (v.kind) {
    case "tiles":
      return {
        head: ["Measure", "Value"],
        rows: [
          ...(v.score ? [[`Score (${v.score.label})`, `${v.score.value}%`]] : []),
          ...v.tiles.map((t) => [t.label, t.value]),
          ...(v.split ?? []).map((p) => [p.label, p.value]),
        ],
      };
    case "rank":
      return { head: ["Supplier", "Risk score", "Level", "Drivers"], rows: v.rows.map((r) => [r.label, r.value, r.level, r.note ?? ""]) };
    case "runway":
      return { head: ["Document", "Supplier", "Expires", "Days left"], rows: v.rows.map((r) => [r.label, r.sub ?? "", r.date, r.days]) };
    case "trend":
      return { head: ["Period", ...v.series.map((s) => s.name)], rows: v.labels.map((l, i) => [l, ...v.series.map((s) => s.data[i] ?? 0)]) };
    case "coa":
      return { head: ["Analyte", "Result", "Spec", "Status"], rows: v.rows.map((r) => [r.name, r.display, r.limit, TONE_LABEL[r.tone] || "—"]) };
    case "checklist":
      return { head: ["Required document", "Status"], rows: v.items.map((i) => [i.label, i.ok ? "On file" : "Missing"]) };
    case "frameworks":
      return {
        head: ["Framework", "Applies to", "Activated", "Met", "In review", "Missing"],
        rows: [
          ...v.active.map((f) => [f.code, f.scope, [f.since, f.by].filter(Boolean).join(" by ") || "—", f.met, f.pending, f.gaps]),
          ...v.suggested.map((f) => [f.code, "Suggested", "Not active", "—", "—", "—"]),
        ],
      };
    case "research":
      return { head: ["Document", "Why", "Authority"], rows: v.findings.map((f) => [f.name, f.detail ?? "", f.authority ?? ""]) };
    case "docstatus":
      return { head: ["Document", "Status", "Details", "Required by"], rows: v.rows.map((r) => [r.label, docStateLabel(r.state), r.detail, r.requiredBy.join(", ") || "Not required"]) };
    case "template":
      return { head: ["Section", "Field"], rows: v.sections.flatMap((sec) => sec.fields.map((f) => [sec.heading, f])) };
  }
}

function TableView({ v }: { v: ChatVisual }) {
  const t = tableOf(v);
  return (
    <div className="cv-table-wrap">
      <table className="cv-table">
        <thead>
          <tr>{t.head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {t.rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={typeof c === "number" ? "num" : undefined}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- tiles + score ring ---------------- */

export function ScoreRing({ value, label, tone }: { value: number; label: string; tone: Tone }) {
  const r = 32;
  const c = 2 * Math.PI * r;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(Math.max(0, Math.min(100, value))));
    return () => cancelAnimationFrame(id);
  }, [value]);
  return (
    <div className="cv-ring" role="img" aria-label={`${value}% ${label}`}>
      <svg viewBox="0 0 80 80" width="88" height="88" aria-hidden>
        <circle cx="40" cy="40" r={r} className="cv-ring-track" />
        <circle
          cx="40"
          cy="40"
          r={r}
          className={`cv-ring-arc ${tone}`}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - shown / 100)}
          transform="rotate(-90 40 40)"
        />
      </svg>
      <div className="cv-ring-num">
        <b>{value}<small>%</small></b>
        <span>{label}</span>
      </div>
    </div>
  );
}

export function SplitBar({ parts }: { parts: NonNullable<TileVisual["split"]> }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const { tip, show, hide } = useTip(boxRef);
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <div className="cv-split" ref={boxRef}>
      <div className="cv-split-bar">
        {parts.map((p) => (
          <span
            key={p.label}
            className={`cv-seg ${p.tone}`}
            style={{ flexGrow: p.value }}
            tabIndex={0}
            aria-label={`${p.label}: ${p.value}`}
            onMouseMove={(e) => show(e, <><b>{p.label}</b><span>{p.value} · {Math.round((p.value / total) * 100)}%</span></>)}
            onFocus={(e) => show(e, <><b>{p.label}</b><span>{p.value}</span></>)}
            onMouseLeave={hide}
            onBlur={hide}
          />
        ))}
      </div>
      <div className="cv-legend">
        {parts.map((p) => (
          <span key={p.label}>
            <i className={`cv-sw ${p.tone}`} />
            {p.label} <b>{p.value}</b>
          </span>
        ))}
      </div>
      <TipBox tip={tip} />
    </div>
  );
}

function TilesViz({ v }: { v: TileVisual }) {
  return (
    <>
      <div className="cv-tiles">
        {v.score && <ScoreRing {...v.score} />}
        <div className="cv-tile-grid">
          {v.tiles.map((t) => (
            <div key={t.label} className="cv-tile">
              <b className={t.tone === "crit" && t.value ? "crit" : undefined}>{t.value}</b>
              <span>
                {t.tone !== "neutral" && <ToneIcon tone={t.tone} />}
                {t.label}
              </span>
            </div>
          ))}
        </div>
      </div>
      {v.split && v.split.length > 1 && <SplitBar parts={v.split} />}
    </>
  );
}

/* ---------------- ranked bars ---------------- */

function RankViz({ v, onAsk }: { v: RankVisual; onAsk?: (q: string) => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const { tip, show, hide } = useTip(boxRef);
  const clickable = !!onAsk && !/sample/i.test(v.subtitle ?? "");
  return (
    <div className="cv-rank" ref={boxRef}>
      {v.rows.map((r, i) => {
        const Tag = clickable ? "button" : "div";
        return (
          <Tag
            key={r.label + i}
            type={clickable ? "button" : undefined}
            className="cv-rank-row"
            style={{ ["--d" as string]: `${i * 50}ms` }}
            onClick={clickable ? () => onAsk?.(`What's missing from ${r.label}? If anything is, request it.`) : undefined}
            onMouseMove={(e: React.MouseEvent) =>
              show(e, <><b>{r.label}</b><span>Risk {r.value}/{v.max} · {r.level}</span>{r.note && <em>{r.note}</em>}{clickable && <em className="hint">Click to check gaps</em>}</>)
            }
            onMouseLeave={hide}
          >
            <span className="cv-rank-top">
              <span className="cv-rank-name">{r.label}</span>
              <span className={`cv-pill ${r.tone}`}>
                <ToneIcon tone={r.tone} />
                {r.level}
              </span>
              <span className="cv-rank-val">{r.value}</span>
            </span>
            <span className="cv-track">
              <span className={`cv-bar ${r.tone}`} style={{ width: `${Math.max(2, (r.value / v.max) * 100)}%` }} />
            </span>
            {r.note && <span className="cv-rank-note">{r.note}</span>}
          </Tag>
        );
      })}
      <TipBox tip={tip} />
    </div>
  );
}

/* ---------------- expiry runway ---------------- */

function fmtShortDate(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function RunwayViz({ v }: { v: RunwayVisual }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const { tip, show, hide } = useTip(boxRef);
  const worstOverdue = Math.max(0, ...v.rows.map((r) => -r.days));
  // Today sits a fifth of the way in when something is already overdue.
  const today = worstOverdue > 0 ? 22 : 0;
  const pos = (days: number) =>
    days >= 0 ? today + (Math.min(days, v.horizonDays) / v.horizonDays) * (100 - today) : today - (Math.min(-days, worstOverdue) / worstOverdue) * today;
  return (
    <div className="cv-runway" ref={boxRef} style={{ ["--today" as string]: `${today}%` }}>
      <div className="cv-runway-axis" aria-hidden>
        <span className="today" style={{ left: `${today}%` }}>Today</span>
        <span style={{ right: 0 }}>{v.horizonDays} d</span>
      </div>
      {v.rows.map((r, i) => {
        const x = pos(r.days);
        const left = Math.min(x, today);
        const width = Math.max(Math.abs(x - today), 1.2);
        const when = r.days < 0 ? `${-r.days} d overdue` : r.days === 0 ? "Today" : `${r.days} d left`;
        return (
          <div
            key={r.label + i}
            className="cv-runway-row"
            style={{ ["--d" as string]: `${i * 45}ms` }}
            tabIndex={0}
            onMouseMove={(e) => show(e, <><b>{r.label}</b>{r.sub && <span>{r.sub}</span>}<span>Expires {fmtShortDate(r.date)} · {when}</span></>)}
            onFocus={(e) => show(e, <><b>{r.label}</b><span>Expires {fmtShortDate(r.date)}</span></>)}
            onMouseLeave={hide}
            onBlur={hide}
          >
            <div className="cv-runway-lbl">
              <span className="cv-runway-name">{r.label}</span>
              {r.sub && <span className="cv-runway-sub">{r.sub}</span>}
            </div>
            <div className="cv-runway-track">
              <span className={`cv-bar ${r.tone}${r.days < 0 ? " neg" : ""}`} style={{ left: `${left}%`, width: `${width}%` }} />
            </div>
            <span className={`cv-runway-when ${r.tone}`}>
              <ToneIcon tone={r.tone} />
              {when}
            </span>
          </div>
        );
      })}
      <TipBox tip={tip} />
    </div>
  );
}

/* ---------------- trend line ---------------- */

const STATUS_SERIES: Record<string, Tone> = { approved: "good", pending: "warn", "pending review": "warn", rejected: "crit", expired: "crit" };

function seriesClasses(names: string[]): string[] {
  const tones = names.map((n) => STATUS_SERIES[n.toLowerCase()]);
  const distinct = new Set(tones).size === tones.length && tones.every(Boolean);
  return names.map((_, i) => (distinct ? `t-${tones[i]}` : `s-${(i % 4) + 1}`));
}

function fmtLabel(l: string) {
  if (/^\d{4}-\d{2}-\d{2}/.test(l)) {
    const d = new Date(`${l.slice(0, 10)}T00:00:00`);
    if (!Number.isNaN(d.getTime())) return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  return l;
}

function niceMax(n: number) {
  if (n <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(n));
  const m = n / p;
  return (m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

function TrendViz({ v }: { v: TrendVisual }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 156;
  const pad = { l: 30, r: 10, t: 10, b: 22 };
  const W = Math.max(width, 240);
  const n = v.labels.length;
  const max = niceMax(Math.max(1, ...v.series.flatMap((s) => s.data)));
  const x = (i: number) => pad.l + (n === 1 ? 0 : (i / (n - 1)) * (W - pad.l - pad.r));
  const y = (val: number) => pad.t + (1 - val / max) * (H - pad.t - pad.b);
  const cls = useMemo(() => seriesClasses(v.series.map((s) => s.name)), [v.series]);
  const paths = v.series.map((s) => s.data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d).toFixed(1)}`).join(""));
  const ticks = [0, max / 2, max];
  const xTicks = n > 2 ? [0, Math.floor((n - 1) / 2), n - 1] : [0, n - 1];

  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const box = (e.currentTarget as SVGRectElement).getBoundingClientRect();
    const px = e.clientX - box.left;
    const i = Math.round(((px) / (box.width || 1)) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <div className="cv-trend" ref={ref}>
      {v.series.length > 1 && (
        <div className="cv-legend top">
          {v.series.map((s, i) => (
            <span key={s.name}>
              <i className={`cv-sw line ${cls[i]}`} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label={`${v.title}: ${v.series.map((s) => s.name).join(", ")}`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? "cv-base" : "cv-grid"} />
              <text x={pad.l - 6} y={y(t) + 3.5} className="cv-axis" textAnchor="end">{Math.round(t)}</text>
            </g>
          ))}
          {xTicks.map((i) => (
            <text key={i} x={x(i)} y={H - 6} className="cv-axis" textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>
              {fmtLabel(v.labels[i])}
            </text>
          ))}
          {v.series.length === 1 && (
            <path d={`${paths[0]}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`} className={`cv-area ${cls[0]}`} />
          )}
          {paths.map((d, i) => (
            <path key={v.series[i].name} d={d} className={`cv-line ${cls[i]}`} pathLength={1} />
          ))}
          {hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="cv-cross" />
              {v.series.map((s, i) => (
                <circle key={s.name} cx={x(hover)} cy={y(s.data[hover] ?? 0)} r={4.5} className={`cv-dot ${cls[i]}`} />
              ))}
            </g>
          )}
          <rect
            x={pad.l}
            y={pad.t}
            width={W - pad.l - pad.r}
            height={H - pad.t - pad.b}
            fill="transparent"
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
          />
        </svg>
      )}
      {hover != null && (
        <div className="cv-tip" style={{ left: Math.min(Math.max(x(hover), 70), W - 70), top: pad.t }}>
          <b>{fmtLabel(v.labels[hover])}</b>
          {v.series.map((s, i) => (
            <span key={s.name} className="row">
              <i className={`cv-sw line ${cls[i]}`} />
              {s.name} <b>{s.data[hover] ?? 0}</b>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- COA vs spec ---------------- */

function CoaViz({ v }: { v: CoaVisual }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const { tip, show, hide } = useTip(boxRef);
  return (
    <div className="cv-coa" ref={boxRef}>
      <div className="cv-coa-key" aria-hidden>
        <span><i className="cv-limit-key" />Spec limit</span>
        <span>Bar = result as a share of the limit</span>
      </div>
      {v.rows.map((r, i) => (
        <div
          key={r.name + i}
          className="cv-coa-row"
          style={{ ["--d" as string]: `${i * 40}ms` }}
          tabIndex={0}
          onMouseMove={(e) => show(e, <><b>{r.name}</b><span>{r.display} · spec {r.limit}</span>{r.flag && <em>{r.flag}</em>}</>)}
          onFocus={(e) => show(e, <><b>{r.name}</b><span>{r.display}</span></>)}
          onMouseLeave={hide}
          onBlur={hide}
        >
          <span className="cv-coa-name">{r.name}</span>
          <span className={`cv-coa-track${r.ratio == null ? " nospec" : ""}`}>
            {r.ratio != null && <span className={`cv-bar ${r.tone}`} style={{ width: `${Math.max(1.5, (r.ratio / 2) * 100)}%` }} />}
            <span className="cv-coa-limit" />
          </span>
          <span className={`cv-coa-val ${r.tone}`}>
            <ToneIcon tone={r.tone} />
            {r.display}
          </span>
        </div>
      ))}
      <TipBox tip={tip} />
    </div>
  );
}

/* ---------------- required-documents checklist ---------------- */

function ChecklistViz({ v, onAsk }: { v: ChecklistVisual; onAsk?: (q: string) => void }) {
  const pct = v.total ? Math.round((v.done / v.total) * 100) : 0;
  return (
    <div className="cv-check">
      <div className="cv-check-head">
        <b>{v.done}<small> of {v.total}</small></b>
        <span>on file · {pct}%</span>
      </div>
      <div className="cv-check-bar" aria-hidden>
        {v.items.map((it, i) => (
          <span key={it.label + i} className={it.ok ? "ok" : "miss"} style={{ ["--d" as string]: `${i * 40}ms` }} />
        ))}
      </div>
      <ul>
        {v.items.map((it, i) => (
          <li key={it.label + i} className={it.ok ? "ok" : "miss"}>
            {it.ok ? <CheckCircle2 className="cv-ti good" aria-hidden /> : <OctagonAlert className="cv-ti crit" aria-hidden />}
            <span className="lbl">{it.label}</span>
            {it.ok ? (
              <span className="st">On file</span>
            ) : onAsk && v.supplier ? (
              <button type="button" className="cv-mini" onClick={() => onAsk(`Request the ${it.label} from ${v.supplier}, due in 14 days.`)}>
                <Send aria-hidden /> Request
              </button>
            ) : (
              <span className="st miss">Missing</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- frameworks ---------------- */

function FrameworksViz({ v, onAsk }: { v: FrameworksVisual; onAsk?: (q: string) => void }) {
  const target = v.supplier ?? "all my suppliers";
  return (
    <div className="cv-fw">
      {v.active.length === 0 ? (
        <p className="cv-fw-empty">No framework is active{v.supplier ? ` for ${v.supplier}` : ""} yet.</p>
      ) : (
        <ul className="cv-fw-list">
          {v.active.map((f, i) => {
            const pct = f.total ? Math.round((f.met / f.total) * 100) : 0;
            const tone: Tone = !f.total ? "neutral" : f.gaps ? "crit" : f.pending ? "warn" : "good";
            return (
              <li key={f.code} className="cv-fw-row" style={{ ["--d" as string]: `${i * 50}ms` }}>
                <div className="cv-fw-top">
                  <span className="cv-fw-code">{f.code}</span>
                  <span className="cv-fw-name">{f.name}</span>
                  <span className="cv-fw-pct">{f.total ? `${pct}%` : "—"}</span>
                </div>
                <div className="cv-fw-meta">
                  <span>{f.scope}</span>
                  {(f.since || f.by) && <span>Since {[f.since, f.by].filter(Boolean).join(" · by ")}</span>}
                  {f.authority && <span>{f.authority}</span>}
                </div>
                {f.total > 0 && (
                  <>
                    <div className="cv-fw-bar" aria-hidden>
                      <span className="good" style={{ width: `${(f.met / f.total) * 100}%` }} />
                      <span className="warn" style={{ width: `${(f.pending / f.total) * 100}%` }} />
                      <span className="miss" style={{ width: `${(f.gaps / f.total) * 100}%` }} />
                    </div>
                    <div className="cv-fw-counts">
                      <span><ToneIcon tone="good" />{f.met} met</span>
                      {f.pending > 0 && <span><ToneIcon tone="warn" />{f.pending} in review</span>}
                      {f.gaps > 0 && <span><ToneIcon tone="crit" />{f.gaps} missing</span>}
                      {tone === "crit" && onAsk && (
                        <button type="button" className="cv-mini" onClick={() => onAsk(`Which ${f.code} requirements are missing for ${target}? Request them.`)}>
                          <Send aria-hidden /> Close gaps
                        </button>
                      )}
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {v.suggested.length > 0 && (
        <div className="cv-fw-sug">
          <h5>Worth adding</h5>
          <ul>
            {v.suggested.map((s) => (
              <li key={s.code}>
                <div>
                  <b>{s.code}</b> <span className="cv-fw-sname">{s.name}</span>
                  <p>{s.reason}</p>
                  {s.documents.length > 0 && <p className="cv-fw-docs">Asks for: {s.documents.slice(0, 4).join(", ")}{s.documents.length > 4 ? ` +${s.documents.length - 4} more` : ""}</p>}
                </div>
                {onAsk && (
                  <button
                    type="button"
                    className="cv-mini"
                    onClick={() =>
                      onAsk(s.ready ? `Activate the ${s.code} framework for ${target}.` : `Research what ${s.code} requires from suppliers and which documents to collect.`)
                    }
                  >
                    {s.ready ? <><Layers aria-hidden /> Activate</> : <><Globe aria-hidden /> Research</>}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ---------------- web research ---------------- */

function ResearchViz({ v }: { v: ResearchVisual }) {
  return (
    <div className="cv-rs">
      {v.summary && <p className="cv-rs-sum">{v.summary}</p>}
      {v.findings.length > 0 && (
        <ol className="cv-rs-list">
          {v.findings.map((f, i) => (
            <li key={f.name + i}>
              <b>{f.name}</b>
              {f.detail && <span>{f.detail}</span>}
              {f.authority && <em>{f.authority}</em>}
            </li>
          ))}
        </ol>
      )}
      {v.sources.length > 0 && (
        <div className="cv-rs-src">
          {v.sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" title={s.title}>
              <ExternalLink aria-hidden />
              {s.host}
            </a>
          ))}
        </div>
      )}
      <p className="cv-rs-note">Found on the web. Reference only, not legal advice.</p>
    </div>
  );
}

/* ---------------- what the supplier already has ---------------- */

function DocStatusViz({ v }: { v: DocStatusVisual }) {
  return (
    <ul className="cv-ds">
      {v.rows.map((r, i) => (
        <li key={r.label + i} className="cv-ds-row" style={{ ["--d" as string]: `${i * 50}ms` }}>
          <span className={`cv-ds-ic t-${r.tone}`} aria-hidden>
            {r.tone === "neutral" ? <Send /> : <ToneIcon tone={r.tone} />}
          </span>
          <div className="cv-ds-main">
            <div className="cv-ds-top">
              <b>{r.label}</b>
              <span className={`cv-ds-st t-${r.tone}`}>{docStateLabel(r.state)}</span>
            </div>
            <span className="cv-ds-detail">{r.detail}</span>
            <span className="cv-ds-req">{r.requiredBy.length ? `Required by ${r.requiredBy.join(", ")}` : "Not in your requirements or active frameworks"}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- drafted template ---------------- */

function TemplateViz({ v }: { v: TemplateVisual }) {
  return (
    <div className="cv-tpl">
      <div className="cv-tpl-head">
        <span className={`cv-tpl-st ${v.status}`}>{v.status === "saved" ? "Saved" : "Draft"}</span>
        {v.documentType && <span>{v.documentType}</span>}
        <span>{v.sections.length} sections · {v.fieldCount} fields · signature block</span>
      </div>
      <ol className="cv-tpl-secs">
        {v.sections.map((sec) => (
          <li key={sec.heading}>
            <b>{sec.heading}</b>
            <span>{sec.fields.join(" · ")}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---------------- card ---------------- */

function VisualCard({ v, onAsk }: { v: ChatVisual; onAsk?: (q: string) => void }) {
  const [table, setTable] = useState(false);
  const Icon = KIND_ICON[v.kind] ?? BarChart3;
  const back = v.kind === "frameworks" || v.kind === "research" || v.kind === "template" || v.kind === "docstatus" ? "Card" : "Chart";
  return (
    <figure className={`cv-card k-${v.kind}`}>
      <figcaption className="cv-head">
        <span className="cv-ic" aria-hidden><Icon /></span>
        <span className="cv-titles">
          <b>{v.title}</b>
          {"subtitle" in v && v.subtitle && <span>{v.subtitle}</span>}
        </span>
        <button
          type="button"
          className={`cv-toggle${table ? " on" : ""}`}
          onClick={() => setTable((t) => !t)}
          aria-pressed={table}
          title={table ? `Show the ${back.toLowerCase()}` : "Show as a table"}
        >
          {table ? <BarChart3 aria-hidden /> : <Table2 aria-hidden />}
          {table ? back : "Table"}
        </button>
      </figcaption>
      <div className="cv-body">
        {table ? (
          <TableView v={v} />
        ) : v.kind === "tiles" ? (
          <TilesViz v={v} />
        ) : v.kind === "rank" ? (
          <RankViz v={v} onAsk={onAsk} />
        ) : v.kind === "runway" ? (
          <RunwayViz v={v} />
        ) : v.kind === "trend" ? (
          <TrendViz v={v} />
        ) : v.kind === "coa" ? (
          <CoaViz v={v} />
        ) : v.kind === "frameworks" ? (
          <FrameworksViz v={v} onAsk={onAsk} />
        ) : v.kind === "research" ? (
          <ResearchViz v={v} />
        ) : v.kind === "template" ? (
          <TemplateViz v={v} />
        ) : v.kind === "docstatus" ? (
          <DocStatusViz v={v} />
        ) : (
          <ChecklistViz v={v} onAsk={onAsk} />
        )}
      </div>
    </figure>
  );
}

export default function Visuals({ visuals, onAsk }: { visuals?: ChatVisual[]; onAsk?: (q: string) => void }) {
  if (!visuals?.length) return null;
  return (
    <div className="cv-stack">
      {visuals.map((v) => (
        <VisualCard key={v.id} v={v} onAsk={onAsk} />
      ))}
    </div>
  );
}
