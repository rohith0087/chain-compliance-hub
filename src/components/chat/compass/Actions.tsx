import { ArrowUpRight, BarChart3, Check, FileText, Mail, Search, Send, ShieldQuestion } from "lucide-react";
import type { ChatAction, ChatConfirm } from "./types";
import { humanize } from "../../../../supabase/functions/_shared/chat/agentUi";

const ICON = { send: Send, mail: Mail, doc: FileText, open: ArrowUpRight, chart: BarChart3, search: Search } as const;

interface ActionBarProps {
  actions?: ChatAction[];
  /** Label of the action already taken on this answer, if any. */
  acted?: string;
  disabled?: boolean;
  onAct: (action: ChatAction) => void;
}

/** One-click next steps under an answer: a prompt for the agent, or a jump into the workspace. */
export function ActionBar({ actions, acted, disabled, onAct }: ActionBarProps) {
  if (!actions?.length) return null;
  return (
    <div className="cc-acts" role="group" aria-label="Next steps">
      {actions.map((a, i) => {
        const Icon = ICON[a.icon] ?? ArrowUpRight;
        // A prompt can be sent once; workspace links stay live.
        const used = !!acted && !!a.prompt;
        return (
          <button
            key={a.id}
            type="button"
            className={`cc-act ${a.style}${acted === a.label ? " picked" : ""}`}
            style={{ ["--d" as string]: `${120 + i * 60}ms` }}
            disabled={(disabled && !!a.prompt) || used}
            onClick={() => onAct(a)}
          >
            {acted === a.label ? <Check aria-hidden /> : <Icon aria-hidden />}
            {a.label}
          </button>
        );
      })}
    </div>
  );
}

interface ConfirmBarProps {
  confirm?: ChatConfirm;
  acted?: string;
  disabled?: boolean;
  onAnswer: (text: string) => void;
}

/** "Create this request?" Yes / Not now, for a write the agent is holding for approval. */
export function ConfirmBar({ confirm, acted, disabled, onAnswer }: ConfirmBarProps) {
  if (!confirm) return null;
  const done = !!acted;
  return (
    <div className={`cc-confirm${done ? " done" : ""}`} role="group" aria-label={confirm.label}>
      <span>
        {done ? <Check aria-hidden /> : <ShieldQuestion aria-hidden />}
        {done ? (acted === confirm.yes ? "Approved" : "Held back") : confirm.label}
      </span>
      {!done && (
        <>
          <button type="button" className="cc-act primary" disabled={disabled} onClick={() => onAnswer(confirm.yes)}>
            <Check aria-hidden />
            {confirm.yes}
          </button>
          <button type="button" className="cc-act" disabled={disabled} onClick={() => onAnswer(confirm.no)}>
            {confirm.no}
          </button>
        </>
      )}
    </div>
  );
}

interface EmailDraft {
  to_email?: string;
  to_name?: string;
  subject?: string;
  body?: string;
  sender_name?: string;
  sender_company?: string;
}

/** A one-off email the agent drafted, shown for review before it is sent. */
export function EmailDraftCard({
  draft,
  acted,
  disabled,
  onSend,
  onEdit,
}: {
  draft: EmailDraft;
  acted?: string;
  disabled?: boolean;
  onSend: () => void;
  onEdit: () => void;
}) {
  return (
    <div className="cc-mail">
      <div className="cc-mail-h">
        <Mail aria-hidden />
        <b>Draft email</b>
        <span>· nothing is sent until you say so</span>
      </div>
      <dl>
        <dt>To</dt>
        <dd>{draft.to_name ? `${draft.to_name} <${draft.to_email}>` : draft.to_email}</dd>
        {draft.subject && (
          <>
            <dt>Subject</dt>
            <dd>{draft.subject}</dd>
          </>
        )}
      </dl>
      {draft.body && <pre>{draft.body}</pre>}
      <div className="cc-acts">
        <button type="button" className={`cc-act primary${acted ? " picked" : ""}`} disabled={disabled || !!acted} onClick={onSend}>
          {acted ? <Check aria-hidden /> : <Send aria-hidden />}
          {acted ? "Approved to send" : "Send email"}
        </button>
        <button type="button" className="cc-act" disabled={disabled || !!acted} onClick={onEdit}>
          Change it
        </button>
      </div>
    </div>
  );
}

interface RequestResult {
  supplier_name?: string;
  created_count?: number;
  document_types?: string[];
  due_date?: string;
  priority?: string;
  failed_count?: number;
  errors?: string[];
}

function fmtDue(iso?: string) {
  if (!iso) return "No due date";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Confirmation that the agent created document requests. */
export function RequestCreatedCard({ data }: { data: RequestResult }) {
  const n = data.created_count ?? 0;
  return (
    <div className="cc-req">
      <div className="cc-req-h">
        <span className="cc-req-ok" aria-hidden>
          <Check />
        </span>
        <span className="cc-req-t">
          <b>
            {n} request{n === 1 ? "" : "s"} sent{data.supplier_name ? ` to ${data.supplier_name}` : ""}
          </b>
          <span>
            Due {fmtDue(data.due_date)}
            {data.priority ? ` · ${data.priority} priority` : ""}
          </span>
        </span>
      </div>
      {data.document_types?.length ? (
        <ul>
          {data.document_types.map((d) => (
            <li key={d}>
              <FileText aria-hidden />
              {humanize(d)}
              <em>Requested</em>
            </li>
          ))}
        </ul>
      ) : null}
      {data.failed_count ? (
        <p className="cc-req-fail">
          {data.failed_count} could not be created{data.errors?.length ? `: ${data.errors.join("; ")}` : "."}
        </p>
      ) : null}
    </div>
  );
}
