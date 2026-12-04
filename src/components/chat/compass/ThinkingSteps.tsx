import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ChatStep } from "./types";

interface Props {
  steps: ChatStep[];
  live: boolean;
  elapsedMs?: number;
  checked?: number;
  stopped?: boolean;
}

function summary(steps: ChatStep[], elapsedMs?: number, checked?: number): string {
  const secs = elapsedMs ? ` · ${(elapsedMs / 1000).toFixed(1)}s` : "";
  if (checked && checked > 0) return `Checked ${checked} record${checked === 1 ? "" : "s"}${secs}`;
  const tools = steps.filter((s) => s.tool).length;
  if (tools > 0) return `Ran ${tools} lookup${tools === 1 ? "" : "s"}${secs}`;
  return `Answered from your workspace${secs}`;
}

/** The "Working…" list that ticks through each step, then folds away. */
export default function ThinkingSteps({ steps, live, elapsedMs, checked, stopped }: Props) {
  const [open, setOpen] = useState(live);
  useEffect(() => {
    if (live) setOpen(true);
    else {
      const t = window.setTimeout(() => setOpen(false), 450);
      return () => window.clearTimeout(t);
    }
  }, [live]);

  if (steps.length === 0) return null;
  const current = [...steps].reverse().find((s) => s.status === "run");
  // Between steps (e.g. the answer is streaming in) say what is happening.
  const liveLabel = current?.label ?? (steps.some((s) => s.status === "ok") ? "Writing the answer" : "Working");

  return (
    <div className={`cc-thk${live ? " live" : ""}${open ? "" : " closed"}`}>
      <button type="button" className="cc-thk-h" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {live ? <span className="cc-spin" aria-hidden /> : stopped ? <span className="cc-halt" aria-hidden /> : <span className="cc-done" aria-hidden />}
        <span className="lbl">{live ? `${liveLabel}…` : stopped ? "Stopped" : summary(steps, elapsedMs, checked)}</span>
        <ChevronDown className="chev" aria-hidden />
      </button>
      <ol>
        {steps.map((s) => (
          <li key={s.id} className={s.status}>
            <i aria-hidden />
            <span>{s.label}</span>
            {s.detail && <em>{s.detail}</em>}
          </li>
        ))}
      </ol>
    </div>
  );
}
