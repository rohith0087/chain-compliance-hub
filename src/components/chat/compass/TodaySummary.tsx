import { useState } from "react";
import { ArrowRight, ChevronRight, Lightbulb, LayoutDashboard, OctagonAlert, AlertTriangle, TrendingUp } from "lucide-react";
import type { Tone } from "./types";
import { ScoreRing, SplitBar, ToneIcon } from "./Visuals";
import "./compass-viz.css";
import "./records.css";

/* Today's compliance summary, drawn from get_compliance_insights_dashboard.
   Only counted values are shown: the old dashboard's random trend line,
   fixed "24h approval time" and derived "efficiency" are left out. */

export interface SummaryMetrics {
  total_documents?: number;
  pending_documents?: number;
  approved_documents?: number;
  rejected_documents?: number;
  expired_documents?: number;
  expiring_soon?: number;
  compliance_score?: number;
}
export interface SummarySupplier {
  id?: string;
  name: string;
  compliance_score?: number;
  documents_count?: number;
  risk_level?: string;
}
export interface SummaryInsight {
  type?: string;
  title?: string;
  description?: string;
  action?: string;
  urgency?: string;
}

interface Props {
  metrics: SummaryMetrics;
  suppliers?: SummarySupplier[];
  insights?: SummaryInsight[];
  timeframe?: string;
  onAsk?: (q: string) => void;
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const TIMEFRAME: Record<string, string> = { "7D": "last 7 days", "30D": "last 30 days", "90D": "last 90 days", "1Y": "last 12 months" };

function scoreTone(s: number): Tone {
  return s >= 85 ? "good" : s >= 60 ? "warn" : "crit";
}
function urgencyTone(u?: string): Tone {
  if (u === "critical" || u === "high") return "crit";
  if (u === "medium") return "warn";
  return "good";
}

export default function TodaySummary({ metrics, suppliers = [], insights = [], timeframe, onAsk }: Props) {
  const [allSup, setAllSup] = useState(false);
  const total = n(metrics.total_documents);
  const approved = n(metrics.approved_documents);
  const pending = n(metrics.pending_documents);
  const rejected = n(metrics.rejected_documents);
  const expired = n(metrics.expired_documents);
  const expiring = n(metrics.expiring_soon);
  const score = Math.max(0, Math.min(100, Math.round(n(metrics.compliance_score))));
  const other = Math.max(0, total - approved - pending - rejected);

  const urgent = expired + expiring;
  const headline =
    total === 0
      ? "No documents on file yet"
      : expired > 0
        ? `${plural(expired, "document")} expired${expiring ? `, ${expiring} more expiring within 30 days` : ""}`
        : expiring > 0
          ? `${plural(expiring, "document")} expiring within 30 days`
          : pending > 0
            ? `${plural(pending, "document")} waiting for your review`
            : "Everything on file is current";
  const sub =
    total === 0
      ? "Request documents from your suppliers to start tracking compliance."
      : `${approved} of ${total} documents approved. The score is the approved share, less 5 points for each expired or expiring document.`;

  const split = [
    { label: "Approved", value: approved, tone: "good" as Tone },
    { label: "In review", value: pending, tone: "warn" as Tone },
    { label: "Rejected", value: rejected, tone: "crit" as Tone },
    { label: "Other", value: other, tone: "neutral" as Tone },
  ].filter((p) => p.value > 0);

  const kpis: { label: string; value: number; tone: Tone; ask: string }[] = [
    { label: "Expired", value: expired, tone: "crit", ask: "Which documents have expired? Offer to request renewals." },
    { label: "Expiring in 30 days", value: expiring, tone: "warn", ask: "Which documents expire in the next 30 days?" },
    { label: "Awaiting review", value: pending, tone: "warn", ask: "Which documents are waiting for my review?" },
    { label: "Rejected", value: rejected, tone: "crit", ask: "Which documents were rejected, and why?" },
  ];

  // Suppliers that need attention first: nothing on file, then lowest score.
  const watch = suppliers
    .filter((s) => (s.risk_level ?? "low") !== "low")
    .sort(
      (a, b) =>
        Number(n(a.documents_count) > 0) - Number(n(b.documents_count) > 0) ||
        n(a.compliance_score) - n(b.compliance_score) ||
        a.name.localeCompare(b.name),
    );
  const sups = allSup ? watch : watch.slice(0, 5);
  const noDocs = suppliers.filter((s) => !n(s.documents_count)).length;

  const tips = insights.filter((t) => t && (t.title || t.description)).slice(0, 3);
  const today = new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

  return (
    <section className="cv-card cr-sum" aria-label="Today's compliance summary">
      <header className="cv-head">
        <span className="cv-ic" aria-hidden><LayoutDashboard /></span>
        <span className="cv-titles">
          <b>Today's compliance summary</b>
          <span>{today} · {plural(total, "document")} · {plural(suppliers.length, "supplier")}{timeframe && TIMEFRAME[timeframe] ? ` · ${TIMEFRAME[timeframe]}` : ""}</span>
        </span>
      </header>

      <div className="cr-sum-body">
        <div className="cr-hero">
          <ScoreRing value={score} label="score" tone={total ? scoreTone(score) : "neutral"} />
          <div className="cr-hero-txt">
            <h4>{headline}</h4>
            <p>{sub}</p>
            {split.length > 1 && <SplitBar parts={split} />}
          </div>
        </div>

        <div className="cr-kpis">
          {kpis.map((k) => {
            const live = !!onAsk && k.value > 0;
            const Tag = live ? "button" : "div";
            return (
              <Tag
                key={k.label}
                {...(live ? { type: "button" as const, onClick: () => onAsk?.(k.ask), title: `Show ${k.label.toLowerCase()}` } : {})}
                className={`cr-kpi${k.value ? "" : " zero"}`}
              >
                <b>{k.value}</b>
                <span>
                  {k.value > 0 && <ToneIcon tone={k.tone} />}
                  {k.label}
                </span>
              </Tag>
            );
          })}
        </div>

        {(watch.length > 0 || tips.length > 0) && (
          <div className="cr-cols">
            {watch.length > 0 && (
              <div className="cr-sec">
                <div className="cr-sec-h">
                  <h5>Suppliers to watch</h5>
                  <span>{watch.length} of {suppliers.length}{noDocs ? ` · ${noDocs} with nothing on file` : ""}</span>
                  {onAsk && <button type="button" onClick={() => onAsk("Rank my suppliers by risk and explain what drives each score.")}>Rank by risk</button>}
                </div>
                <ul className="cr-sups">
                  {sups.map((s) => {
                    const docs = n(s.documents_count);
                    const sc = Math.max(0, Math.min(100, Math.round(n(s.compliance_score))));
                    const tone: Tone = docs ? scoreTone(sc) : "crit";
                    return (
                      <li key={s.id || s.name}>
                        <button
                          type="button"
                          className="cr-sup"
                          onClick={() => onAsk?.(`What's missing from ${s.name}? If anything is, request it.`)}
                          disabled={!onAsk}
                          title={`Check what's missing from ${s.name}`}
                        >
                          <span className="cr-sup-name">
                            <b>{s.name}</b>
                            <span>{docs ? `${plural(docs, "document")} · ${sc}% approved` : "No documents on file"}</span>
                          </span>
                          <span className={`cr-meter${docs ? "" : " none"}`} aria-hidden>
                            <span className="cv-track"><span className={`cv-bar ${tone}`} style={{ width: `${docs ? Math.max(sc, 3) : 0}%` }} /></span>
                            <em>{docs ? `${sc}%` : "Nothing yet"}</em>
                          </span>
                          <ChevronRight className="cr-chev" aria-hidden width={15} height={15} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {watch.length > 5 && (
                  <div className="cr-sec-h">
                    <button type="button" style={{ marginLeft: 0 }} onClick={() => setAllSup((v) => !v)}>
                      {allSup ? "Show fewer" : `Show all ${watch.length}`}
                    </button>
                  </div>
                )}
              </div>
            )}

            {tips.length > 0 && (
              <div className="cr-sec">
                <div className="cr-sec-h"><h5>Suggested next steps</h5></div>
                <ul className="cr-tips">
                  {tips.map((t, i) => {
                    const tone = urgencyTone(t.urgency);
                    const Icon = t.type === "opportunity" ? TrendingUp : tone === "crit" ? OctagonAlert : tone === "warn" ? AlertTriangle : Lightbulb;
                    return (
                      <li key={i} className="cr-tip">
                        <span className={`cr-tip-ic t-${tone}`} aria-hidden><Icon /></span>
                        <div>
                          {t.title && <b>{t.title}</b>}
                          {t.description && <p>{t.description}</p>}
                          {t.action && onAsk && (
                            <button type="button" onClick={() => onAsk(t.action!)}>
                              {t.action}
                              <ArrowRight aria-hidden />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
        {urgent === 0 && total > 0 && watch.length === 0 && tips.length === 0 && (
          <p className="cr-allclear">No supplier needs attention today.</p>
        )}
      </div>
    </section>
  );
}
