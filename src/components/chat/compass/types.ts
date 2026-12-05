// Shapes shared by the Compliance Compass chat UI and the simple-rag-chat
// edge function (see supabase/functions/simple-rag-chat/index.ts:
// createSourceRegistry, TOOL_STEP_LABELS).

export type SourceOpen =
  | { type: "tab"; tab: string }
  | { type: "route"; path: string }
  | { type: "document"; id: string; file_path?: string | null; title?: string | null }
  | { type: "url"; url: string };

export interface ChatSource {
  n: number;
  kind: "help" | "requirement" | "document" | "supplier" | "metric" | "record" | "web";
  title: string;
  kicker: string;
  snippet: string;
  open?: SourceOpen;
}

// Charts, next-step buttons and the confirm bar are computed on the server
// from the tool results (supabase/functions/_shared/chat/agentUi.ts).
export type {
  ChatVisual,
  ChatAction,
  ChatConfirm,
  Tone,
  TileVisual,
  RankVisual,
  RunwayVisual,
  TrendVisual,
  CoaVisual,
  ChecklistVisual,
  FrameworksVisual,
  ResearchVisual,
  TemplateVisual,
  DocStatusVisual,
} from "../../../../supabase/functions/_shared/chat/agentUi";
import type { ChatVisual, ChatAction, ChatConfirm } from "../../../../supabase/functions/_shared/chat/agentUi";

export type StepStatus = "run" | "ok" | "warn";

export interface ChatStep {
  id: string;
  label: string;
  status: StepStatus;
  detail?: string;
  tool?: string;
}

/** Extra per-message state the Compass UI keeps in Message.metadata. */
export interface CompassMeta {
  sources?: ChatSource[];
  checked?: number;
  steps?: ChatStep[];
  elapsedMs?: number;
  streaming?: boolean;
  stopped?: boolean;
  visuals?: ChatVisual[];
  actions?: ChatAction[];
  confirm?: ChatConfirm;
  /** Set once the user has clicked an action or answered the confirm bar. */
  acted?: string;
}
