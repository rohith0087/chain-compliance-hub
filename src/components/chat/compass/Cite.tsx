import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { markdownComponents } from "@/components/chat/MarkdownMessage";
import { ChevronRight, FileText, Building2, BookOpen, ListChecks, BarChart3, Database, Globe } from "lucide-react";
import { linkifyCitations, citedSources } from "./citations";
import type { ChatSource } from "./types";

interface CiteCtx {
  byN: Map<number, ChatSource>;
  active: number | null;
  setActive: (n: number | null) => void;
  onOpen: (src: ChatSource) => void;
}

const CiteContext = createContext<CiteCtx | null>(null);

/** Scopes citation chips and the sources row of one answer. */
export function CiteProvider({ sources, onOpen, children }: { sources?: ChatSource[]; onOpen: (src: ChatSource) => void; children: ReactNode }) {
  const [active, setActive] = useState<number | null>(null);
  const value = useMemo(
    () => ({ byN: new Map((sources ?? []).map((s) => [s.n, s])), active, setActive, onOpen }),
    [sources, active, onOpen],
  );
  return <CiteContext.Provider value={value}>{children}</CiteContext.Provider>;
}

const KIND_ICON = {
  document: FileText,
  supplier: Building2,
  help: BookOpen,
  requirement: ListChecks,
  metric: BarChart3,
  record: Database,
  web: Globe,
} as const;

function openLabel(src: ChatSource): string {
  if (!src.open) return "";
  if (src.open.type === "document") return "Open the document";
  if (src.open.type === "route" && src.open.path === "/help") return "Read the full guide";
  if (src.open.type === "url") return "Open the source";
  return "Open in the workspace";
}

function SourceCard({ src, onOpen }: { src: ChatSource; onOpen: (s: ChatSource) => void }) {
  const Icon = KIND_ICON[src.kind] ?? Database;
  return (
    <div className="cc-pop-in">
      <span className="cc-kicker">
        <Icon aria-hidden />
        {src.kicker}
      </span>
      <b>{src.title}</b>
      {src.snippet && <q>{src.snippet}</q>}
      {src.open && (
        <button type="button" className="cc-pop-open" onClick={() => onOpen(src)}>
          {openLabel(src)} <ChevronRight aria-hidden />
        </button>
      )}
    </div>
  );
}

/** A numbered citation chip with a hover / tap card for its source. */
export function CiteChip({ n }: { n: number }) {
  const ctx = useContext(CiteContext);
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const src = ctx?.byN.get(n);
  if (!ctx || !src) return null;

  const cancelClose = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const show = () => {
    cancelClose();
    setOpen(true);
    ctx.setActive(n);
  };
  const hide = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
      ctx.setActive(null);
    }, 140);
  };

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); ctx.setActive(o ? n : null); }}>
      <PopoverTrigger asChild>
        {/* A plain inline span (not an inline-block button) so the chip never
            wraps away from the word or punctuation it belongs to. */}
        <span
          role="button"
          tabIndex={0}
          className={`cc-cite${ctx.active === n ? " on" : ""}`}
          aria-label={`Source ${n}: ${src.title}`}
          onMouseEnter={show}
          onMouseLeave={hide}
          onFocus={show}
          onBlur={hide}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setOpen((o) => !o);
            }
          }}
        >
          {n}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="center"
        sideOffset={8}
        className="cc-pop"
        onMouseEnter={cancelClose}
        onMouseLeave={hide}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <SourceCard src={src} onOpen={(s) => { setOpen(false); ctx.onOpen(s); }} />
      </PopoverContent>
    </Popover>
  );
}

const citedComponents = {
  ...markdownComponents,
  a: ({ href, children, ...props }: { href?: string; children?: ReactNode }) => {
    if (href?.startsWith("#cite-")) return <CiteChip n={Number(href.slice(6))} />;
    return (
      <a className="text-primary underline underline-offset-2" target="_blank" rel="noopener noreferrer" href={href} {...props}>
        {children}
      </a>
    );
  },
};

/** Markdown answer with [n] markers rendered as citation chips. */
export function CitedMarkdown({ text, streaming }: { text: string; streaming?: boolean }) {
  const ctx = useContext(CiteContext);
  const sources = useMemo(() => (ctx ? Array.from(ctx.byN.values()) : []), [ctx]);
  const md = useMemo(() => linkifyCitations(text, sources), [text, sources]);
  return (
    <div className={`cc-md prose prose-sm dark:prose-invert max-w-none${streaming ? " is-streaming" : ""}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={citedComponents as never}>
        {md}
      </ReactMarkdown>
    </div>
  );
}

/** "Sources" row: the records this answer actually cited. */
export function SourcesRow({ text }: { text: string }) {
  const ctx = useContext(CiteContext);
  const cited = useMemo(() => citedSources(text, ctx ? Array.from(ctx.byN.values()) : []), [text, ctx]);
  if (!ctx || cited.length === 0) return null;
  return (
    <div className="cc-srcs" aria-label="Sources">
      <span className="cc-label">Sources</span>
      {cited.map((s) => {
        const Icon = KIND_ICON[s.kind] ?? Database;
        return (
          <button
            key={s.n}
            type="button"
            className={ctx.active === s.n ? "on" : undefined}
            onMouseEnter={() => ctx.setActive(s.n)}
            onMouseLeave={() => ctx.setActive(null)}
            onClick={() => ctx.onOpen(s)}
            title={`${s.kicker} · ${s.title}`}
            disabled={!s.open}
          >
            <i>{s.n}</i>
            <Icon aria-hidden className="cc-src-ic" />
            <span>{s.title}</span>
          </button>
        );
      })}
    </div>
  );
}
