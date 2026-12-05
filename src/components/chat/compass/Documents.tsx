import { useState } from "react";
import {
  Building2,
  CalendarClock,
  Check,
  ChevronDown,
  Eye,
  FileCheck2,
  FileClock,
  FileText,
  FileWarning,
  FileX2,
  Link2,
  Loader2,
  MessageSquareText,
  SquareArrowOutUpRight,
} from "lucide-react";
import type { Tone } from "./types";
import { ToneIcon } from "./Visuals";
import { humanize } from "../../../../supabase/functions/_shared/chat/agentUi";
import "./records.css";

export interface ChatDocument {
  id: string;
  title: string;
  supplier_name?: string;
  document_type: string;
  expiration_date?: string;
  status: string;
  file_path?: string;
}

interface DocumentListProps {
  docs: ChatDocument[];
  onPreview: (doc: ChatDocument) => void;
  onOpenTab: (doc: ChatDocument) => void;
  onCopyLink: (doc: ChatDocument) => Promise<boolean>;
  onAsk?: (question: string) => void;
}

const DAY = 86_400_000;
const SHOWN = 3;

function statusOf(status: string, expiry?: string): { tone: Tone; label: string; Icon: typeof FileText } {
  const s = (status || "").toLowerCase();
  if (expiry && new Date(expiry).getTime() < Date.now()) return { tone: "crit", label: "Expired", Icon: FileWarning };
  if (s === "approved") return { tone: "good", label: "Approved", Icon: FileCheck2 };
  if (s === "rejected") return { tone: "crit", label: "Rejected", Icon: FileX2 };
  if (s.includes("pending") || s === "submitted" || s.includes("review")) return { tone: "warn", label: "In review", Icon: FileClock };
  return { tone: "neutral", label: humanize(s || "unknown"), Icon: FileText };
}

function expiryText(iso?: string): { text: string; tone: Tone } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const date = d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const days = Math.round((d.getTime() - Date.now()) / DAY);
  if (days < 0) return { text: `Expired ${date} · ${-days} day${days === -1 ? "" : "s"} ago`, tone: "crit" };
  if (days === 0) return { text: `Expires today`, tone: "crit" };
  if (days <= 30) return { text: `Expires ${date} · in ${days} day${days === 1 ? "" : "s"}`, tone: "warn" };
  return { text: `Expires ${date}`, tone: "neutral" };
}

function DocRow({ doc, i, onPreview, onOpenTab, onCopyLink, onAsk }: { doc: ChatDocument; i: number } & Omit<DocumentListProps, "docs">) {
  const st = statusOf(doc.status, doc.expiration_date);
  const exp = expiryText(doc.expiration_date);
  const [copy, setCopy] = useState<"idle" | "busy" | "done">("idle");
  const hasFile = !!doc.file_path;
  const type = humanize(doc.document_type || "Document");
  const showType = type.toLowerCase() !== (doc.title || "").toLowerCase();

  async function copyLink() {
    if (copy === "busy") return;
    setCopy("busy");
    const ok = await onCopyLink(doc);
    setCopy(ok ? "done" : "idle");
    if (ok) window.setTimeout(() => setCopy("idle"), 2200);
  }

  return (
    <li className={`cr-doc t-${st.tone}`} style={{ ["--d" as string]: `${i * 50}ms` }}>
      <span className={`cr-doc-ic t-${st.tone}`} aria-hidden>
        <st.Icon />
      </span>
      <div className="cr-doc-main">
        <div className="cr-doc-top">
          <button
            type="button"
            className="cr-doc-title"
            onClick={() => (hasFile ? onPreview(doc) : onAsk?.(`Tell me about the ${doc.title}${doc.supplier_name ? ` from ${doc.supplier_name}` : ""}.`))}
            title={hasFile ? "Preview this document" : doc.title}
          >
            {doc.title}
          </button>
          <span className={`cv-pill ${st.tone === "neutral" ? "" : st.tone}`}>
            <ToneIcon tone={st.tone} />
            {st.label}
          </span>
        </div>
        <div className="cr-doc-meta">
          {doc.supplier_name && (
            <span><Building2 aria-hidden />{doc.supplier_name}</span>
          )}
          {showType && <span className="cr-doc-type">{type}</span>}
          {exp && (
            <span className={`cr-exp t-${exp.tone}`}><CalendarClock aria-hidden />{exp.text}</span>
          )}
        </div>
        <div className="cr-doc-acts">
          {hasFile ? (
            <>
              <button type="button" className="cr-btn primary" onClick={() => onPreview(doc)}>
                <Eye aria-hidden /><span>Preview</span>
              </button>
              <button type="button" className="cr-btn" onClick={() => onOpenTab(doc)} title="Open in a new tab">
                <SquareArrowOutUpRight aria-hidden /><span>New tab</span>
              </button>
            </>
          ) : (
            <span className="cr-nofile">No file attached</span>
          )}
          {doc.id && (
            <button type="button" className={`cr-btn${copy === "done" ? " ok" : ""}`} onClick={copyLink} disabled={copy === "busy"} title="Copy a 30-day view link">
              {copy === "busy" ? <Loader2 className="spin" aria-hidden /> : copy === "done" ? <Check aria-hidden /> : <Link2 aria-hidden />}
              <span>{copy === "done" ? "Link copied" : "Copy link"}</span>
            </button>
          )}
          {onAsk && (
            <button
              type="button"
              className="cr-btn ghost"
              onClick={() => onAsk(`What should I know about the ${doc.title}${doc.supplier_name ? ` from ${doc.supplier_name}` : ""}? Check its status, expiry and anything missing.`)}
              title="Ask Compass about this document"
            >
              <MessageSquareText aria-hidden /><span>Ask</span>
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

/** Documents found for an answer: compact rows with preview, open, share and ask. */
export default function DocumentList({ docs, ...handlers }: DocumentListProps) {
  const [all, setAll] = useState(false);
  if (!docs.length) return null;
  const counts = docs.reduce<Record<Tone, number>>(
    (acc, d) => {
      acc[statusOf(d.status, d.expiration_date).tone]++;
      return acc;
    },
    { good: 0, warn: 0, crit: 0, neutral: 0 },
  );
  const shown = all ? docs : docs.slice(0, SHOWN);
  return (
    <section className="cv-card cr-docs" aria-label={`${docs.length} documents`}>
      <header className="cv-head">
        <span className="cv-ic" aria-hidden><FileText /></span>
        <span className="cv-titles">
          <b>{docs.length === 1 ? "1 document" : `${docs.length} documents`}</b>
          <span className="cr-counts">
            {counts.good > 0 && <em><i className="cv-sw good" />{counts.good} approved</em>}
            {counts.warn > 0 && <em><i className="cv-sw warn" />{counts.warn} in review</em>}
            {counts.crit > 0 && <em><i className="cv-sw crit" />{counts.crit} need action</em>}
          </span>
        </span>
      </header>
      <ul className="cr-doc-list">
        {shown.map((d, i) => (
          <DocRow key={d.id || `${d.title}-${i}`} doc={d} i={i} {...handlers} />
        ))}
      </ul>
      {docs.length > SHOWN && (
        <button type="button" className="cr-more" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? "Show fewer" : `Show ${docs.length - SHOWN} more`}
          <ChevronDown aria-hidden className={all ? "up" : undefined} />
        </button>
      )}
    </section>
  );
}
