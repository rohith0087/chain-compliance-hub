import type { ChatSource, ChatStep } from "./types";
import { possessive } from "./citations";

interface FollowupInput {
  question?: string;
  steps?: ChatStep[];
  sources?: ChatSource[];
  scopedName?: string | null;
}

// Next questions under an answer, picked from what the answer was built on
// (the tools that ran and the kinds of sources it cited).
export function suggestFollowups({ question, steps, sources, scopedName }: FollowupInput): string[] {
  const tools = new Set((steps ?? []).map((s) => s.tool).filter(Boolean));
  const kinds = new Set((sources ?? []).map((s) => s.kind));
  const out: string[] = [];
  const add = (...qs: string[]) => out.push(...qs);

  if (tools.has("get_missing_required_documents")) {
    add("Request the missing documents", "Draft an email about what's missing");
  }
  if (tools.has("query_documents") || kinds.has("document")) {
    add("Which of these expire in the next 60 days?", "Draft renewal requests for anything expiring soon");
  }
  if (tools.has("query_suppliers") || kinds.has("supplier")) {
    add("Which of these suppliers have open compliance gaps?", "Rank them by compliance risk");
  }
  if (tools.has("get_compliance_metrics") || tools.has("get_compliance_insights_dashboard") || kinds.has("metric")) {
    add("What's pulling the compliance score down?", "Chart document status by supplier");
  }
  if (tools.has("draft_compliance_email") || tools.has("draft_generic_email")) {
    add("Make the email shorter and firmer", "Create a follow-up task for next week");
  }
  if (scopedName) {
    add(`What should we ask ${scopedName} for first?`, `When is ${possessive(scopedName)} next renewal due?`);
  }
  if (kinds.has("requirement") && !scopedName) {
    add("Which requirements are still unmet?");
  }
  if (kinds.has("help")) {
    add("Walk me through it step by step");
  }
  add("What needs my attention this week?", "Which suppliers are most at risk right now?");

  const asked = (question ?? "").trim().toLowerCase();
  return Array.from(new Set(out)).filter((q) => q.toLowerCase() !== asked).slice(0, 3);
}
