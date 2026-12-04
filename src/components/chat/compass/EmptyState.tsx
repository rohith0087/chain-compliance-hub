import { ArrowRight } from "lucide-react";
import { possessive } from "./citations";

interface Suggestion {
  q: string;
  tag: string;
}

interface Props {
  firstName?: string | null;
  companyName?: string | null;
  industry?: string | null;
  scopedName?: string | null;
  supplierHint?: string | null;
  onAsk: (q: string) => void;
  disabled?: boolean;
  compact?: boolean;
  /** The supplier focus is fixed by the page (no switching). */
  locked?: boolean;
}

function dayPart(d = new Date()): "morning" | "afternoon" | "evening" {
  const h = d.getHours();
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

function industryQuestion(industry?: string | null): Suggestion | null {
  const i = (industry ?? "").toLowerCase();
  if (/food|beverage|ingredient|dairy|meat|bakery|produce/.test(i)) return { q: "Are our suppliers' GFSI certificates (SQF, BRCGS, FSSC) all current?", tag: "Food safety" };
  if (/pharma|biotech|medical|health/.test(i)) return { q: "Which suppliers are missing a current GMP certificate or quality agreement?", tag: "GMP" };
  if (/chemic|coating|plastic/.test(i)) return { q: "Which safety data sheets are out of date?", tag: "SDS" };
  if (/auto|aerospace|aviation/.test(i)) return { q: "Which suppliers are missing IATF 16949 or AS9100 certificates?", tag: "Quality" };
  if (/electr|semiconductor/.test(i)) return { q: "Which suppliers still owe RoHS or REACH declarations?", tag: "Materials" };
  if (/apparel|textile|fashion/.test(i)) return { q: "Which suppliers lack forced-labour traceability documents?", tag: "Traceability" };
  return null;
}

function buildSuggestions({ scopedName, industry, supplierHint }: Props): Suggestion[] {
  if (scopedName) {
    return [
      { q: `Is ${scopedName} compliant right now?`, tag: "Status" },
      { q: `What's missing from ${scopedName}?`, tag: "Gaps" },
      { q: `When does ${possessive(scopedName)} next certificate expire?`, tag: "Renewals" },
      { q: `Draft an email asking ${scopedName} for what's missing`, tag: "Email" },
    ];
  }
  const list: Suggestion[] = [
    { q: "What needs my attention today?", tag: "Today" },
    { q: "Which documents expire in the next 30 days?", tag: "Renewals" },
    { q: "Which suppliers have open compliance gaps?", tag: "Gaps" },
  ];
  const ind = industryQuestion(industry);
  if (ind) list.push(ind);
  if (supplierHint) list.push({ q: `Show me documents from ${supplierHint}`, tag: "Supplier" });
  list.push({ q: "Give me a compliance overview with the key numbers", tag: "Overview" });
  return list.slice(0, 5);
}

/** Personal greeting with tagged starter questions. */
export default function EmptyState(props: Props) {
  const { firstName, companyName, scopedName, onAsk, disabled, compact, locked } = props;
  const greeting = `Good ${dayPart()}${firstName ? `, ${firstName}` : ""}.`;
  const suggestions = buildSuggestions(props);
  return (
    <div className={`cc-empty${compact ? " compact" : ""}`}>
      <div className="cc-orb" aria-hidden>
        <img src="/brand/compliance-compass-on-dark.svg" alt="" />
      </div>
      <h2>
        {greeting} <span>{scopedName ? `What do you want to know about ${scopedName}?` : "What do you want to know?"}</span>
      </h2>
      <p>
        {scopedName
          ? `Answers come from ${possessive(scopedName)} requirements, evidence and gaps, and every fact links to its record.${locked ? "" : " Type @ to switch suppliers."}`
          : `I read ${companyName ? possessive(companyName) : "your"} suppliers, documents and requirements, and cite the record behind every fact. Type @ to focus on one supplier.`}
      </p>
      <div className="cc-sugs">
        {suggestions.map((s) => (
          <button key={s.q} type="button" onClick={() => onAsk(s.q)} disabled={disabled}>
            <span>{s.q}</span>
            <small>{s.tag}</small>
            <ArrowRight aria-hidden />
          </button>
        ))}
      </div>
    </div>
  );
}
