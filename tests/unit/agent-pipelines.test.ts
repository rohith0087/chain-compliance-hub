import { describe, expect, it } from "vitest";
import {
  collectSources,
  draftRequiredFields,
  nameMatches,
  normalizeDraft,
  outcomeStatus,
  parseResearch,
  scopeLabel,
  suggestFrameworks,
  summarizeFrameworks,
} from "../../supabase/functions/_shared/chat/agentPipelines";
import { buildActions, buildConfirm, buildVisuals } from "../../supabase/functions/_shared/chat/agentUi";

const SQF = { id: "f-sqf", code: "SQF", name: "Safe Quality Food", authority: "SQFI", industry: "Food & Beverage" };
const HACCP = { id: "f-haccp", code: "HACCP", name: "Hazard Analysis", authority: "Codex", industry: "Food & Beverage" };

describe("scopeLabel / nameMatches / outcomeStatus", () => {
  it("names who a framework applies to", () => {
    expect(scopeLabel(true, ["Acme"])).toBe("All suppliers");
    expect(scopeLabel(false, ["Acme"])).toBe("Acme only");
    expect(scopeLabel(false, ["Acme", "Blue"])).toBe("Acme and Blue");
    expect(scopeLabel(false, ["A", "B", "C", "D"])).toBe("A, B +2 more");
    expect(scopeLabel(false, [])).toBe("No suppliers");
  });
  it("matches supplier names loosely", () => {
    expect(nameMatches("Test Client LLC", "test client")).toBe(true);
    expect(nameMatches("Acme", "")).toBe(false);
  });
  it("maps requirement outcomes", () => {
    expect(outcomeStatus("compliant")).toBe("met");
    expect(outcomeStatus("under_review")).toBe("pending");
    expect(outcomeStatus("expired")).toBe("missing");
    expect(outcomeStatus(null)).toBe("missing");
  });
});

describe("summarizeFrameworks", () => {
  const supplierNames = new Map([["s1", "Test Client"], ["s2", "Blue River"]]);
  const profileNames = new Map([["u1", "Rohith"]]);
  const activations = [
    { framework_id: "f-sqf", supplier_id: null, activated_at: "2026-10-01T00:00:00Z", activated_by: "u1" },
    { framework_id: "f-sqf", supplier_id: "s1", activated_at: "2026-09-01T00:00:00Z", activated_by: null },
    { framework_id: "f-haccp", supplier_id: "s2", activated_at: "2026-11-02T00:00:00Z", activated_by: null },
  ];
  const coverage = [
    { framework_code: "SQF", supplier_id: "s1", total: 4, compliant: 2, gaps: 1, pending: 1 },
    { framework_code: "SQF", supplier_id: "s2", total: 4, compliant: 4, gaps: 0, pending: 0 },
    { framework_code: "HACCP", supplier_id: "s2", total: 3, compliant: 0, gaps: 3, pending: 0 },
  ];

  it("summarises buyer-wide scope, who activated it and coverage", () => {
    const rows = summarizeFrameworks({ frameworks: [SQF, HACCP], activations, coverage, supplierNames, profileNames });
    expect(rows.map((r) => r.code)).toEqual(["HACCP", "SQF"]); // most gaps first
    const sqf = rows.find((r) => r.code === "SQF")!;
    expect(sqf.scope).toBe("All suppliers");
    expect(sqf.since).toBe("2026-10-01");
    expect(sqf.by).toBe("Rohith");
    expect([sqf.total, sqf.met, sqf.pending, sqf.gaps]).toEqual([8, 6, 1, 1]);
    expect(rows.find((r) => r.code === "HACCP")!.scope).toBe("Blue River only");
  });

  it("scopes to one supplier", () => {
    const rows = summarizeFrameworks({ frameworks: [SQF, HACCP], activations, coverage, supplierNames, profileNames, supplierId: "s1" });
    expect(rows.map((r) => r.code)).toEqual(["SQF"]);
    expect([rows[0].total, rows[0].met]).toEqual([4, 2]);
  });
});

describe("suggestFrameworks", () => {
  it("suggests inactive frameworks for the industry, ready ones first, never internal", () => {
    const out = suggestFrameworks({
      frameworks: [
        { ...SQF, ready: true, documents: ["SQF certificate"] },
        { id: "f-fsma", code: "FSMA-204", name: "Traceability", industry: "Food & Beverage", ready: true, documents: ["KDE log", "Lot code plan"] },
        { id: "f-brc", code: "BRCGS", name: "BRC", industry: "Food & Beverage", ready: false, documents: [] },
        { id: "f-iso", code: "ISO-9001", name: "Quality", industry: "Quality", ready: false, documents: [] },
        { id: "f-cpsc", code: "US-CPSC", name: "Consumer products", industry: "Consumer Products", ready: true, documents: ["CPC"] },
        { id: "f-int", code: "DEFAULT", name: "Internal", industry: "Internal", ready: true, documents: [] },
      ],
      activeCodes: new Set(["SQF"]),
      industry: "Food & Beverage",
    });
    expect(out.map((f) => f.code)).toEqual(["FSMA-204", "BRCGS", "ISO-9001"]);
    expect(out[0].reason).toContain("2 documents defined");
    expect(out[1].reason).toContain("requirements not loaded");
  });
});

describe("parseResearch / collectSources", () => {
  it("reads the summary and document lines", () => {
    const text = `SUMMARY: Food facilities must keep lot-level records ([FDA](https://fda.gov/x)).\n\nDOCUMENTS:\n- Traceability Lot Code plan | Required by FSMA 204 | FDA\n- **Supplier list** | Who you buy from\nnot a bullet`;
    const r = parseResearch(text);
    expect(r.summary).toBe("Food facilities must keep lot-level records (FDA).");
    expect(r.documents).toEqual([
      { name: "Traceability Lot Code plan", why: "Required by FSMA 204", authority: "FDA" },
      { name: "Supplier list", why: "Who you buy from", authority: undefined },
    ]);
  });
  it("collects unique web citations without tracking params", () => {
    const payload = {
      output: [
        {
          content: [
            {
              annotations: [
                { type: "url_citation", url: "https://fda.gov/a?utm_source=openai", title: "FDA" },
                { type: "url_citation", url: "https://fda.gov/a", title: "dup" },
                { type: "url_citation", url: "javascript:alert(1)", title: "bad" },
                { type: "file_citation", url: "https://x.com" },
              ],
            },
          ],
        },
      ],
    };
    expect(collectSources(payload)).toEqual([{ url: "https://fda.gov/a", title: "FDA" }]);
  });
});

describe("normalizeDraft", () => {
  it("cleans a model draft into a template", () => {
    const d = normalizeDraft(
      {
        title: "Allergen Control Statement",
        sections: [
          { heading: "Company", fields: ["Legal name", { label: "Site address", kind: "long" }, { label: "" }] },
          { heading: "Allergens", fields: [{ label: "Do you handle peanuts?", kind: "yesno" }, { label: "Bad kind", kind: "weird" }] },
          { heading: "Empty", fields: [] },
        ],
      },
      "Fallback",
    )!;
    expect(d.document_type).toBe("allergen_control_statement");
    expect(d.sections.map((s) => s.heading)).toEqual(["Company", "Allergens"]);
    expect(d.sections[1].fields[1].kind).toBe("text");
    expect(d.attestation).toMatch(/accurate/);
    expect(draftRequiredFields(d)).toEqual(["Legal name", "Site address", "Do you handle peanuts?", "Bad kind"]);
  });
  it("rejects a draft with no fields", () => {
    expect(normalizeDraft({ title: "x", sections: [] }, "F")).toBeNull();
    expect(normalizeDraft(null, "F")).toBeNull();
  });
});

describe("agentUi: framework, research and template cards", () => {
  it("draws the frameworks card and offers activation", () => {
    const run = {
      name: "get_frameworks",
      args: {},
      result: {
        success: true,
        supplier: { id: "s1", name: "Test Client" },
        active: [{ code: "SQF", name: "Safe Quality Food", scope: "All suppliers", total: 4, met: 2, pending: 1, gaps: 1 }],
        suggested: [{ code: "FSMA-204", name: "Traceability", reason: "FDA", ready: true, documents: ["KDE log"] }],
      },
    };
    const [v] = buildVisuals([run]);
    expect(v.kind).toBe("frameworks");
    expect(v.title).toBe("Test Client's frameworks");
    const acts = buildActions([run]);
    expect(acts.find((a) => a.id === "fw-activate")?.prompt).toContain("Activate the FSMA-204 framework");
  });

  it("previews an activation as a checklist with a confirm bar", () => {
    const run = {
      name: "activate_framework",
      args: {},
      result: {
        requires_confirmation: true,
        confirm_kind: "activate_framework",
        framework: { id: "f", code: "FSMA-204", name: "Traceability" },
        target_label: "Test Client",
        single_supplier_name: "Test Client",
        request_count: 1,
        evidence: [{ name: "KDE log", document_type: "kde_log", on_file: false }, { name: "Plan", document_type: "plan", on_file: true }],
      },
    };
    const [v] = buildVisuals([run]);
    expect(v.kind).toBe("checklist");
    expect(buildConfirm(null, [run])).toEqual({ label: "Activate FSMA-204 for Test Client?", yes: "Yes, activate", no: "Not now" });
  });

  it("draws research with sources and a template draft", () => {
    const [r] = buildVisuals([
      {
        name: "research_compliance_requirements",
        args: {},
        result: { topic: "FSMA 204", summary: "Keep KDEs.", documents: [{ name: "KDE log", why: "Rule" }], sources: [{ title: "FDA", url: "https://www.fda.gov/food" }] },
      },
    ]);
    expect(r.kind === "research" && r.sources[0].host).toBe("fda.gov");
    const draft = { title: "KDE Log", document_type: "kde_log", sections: [{ heading: "Lots", fields: [{ label: "Lot code" }, { label: "Date" }] }] };
    const [t] = buildVisuals([{ name: "draft_document_template", args: {}, result: { requires_confirmation: true, draft } }]);
    expect(t.kind === "template" && [t.status, t.fieldCount]).toEqual(["draft", 2]);
    const [saved] = buildVisuals([{ name: "draft_document_template", args: {}, result: { success: true, draft } }]);
    expect(saved.kind === "template" && saved.status).toBe("saved");
  });

  it("turns generated-code chart data into a native trend", () => {
    const [v] = buildVisuals([
      {
        name: "generate_visualization_code",
        args: {},
        result: { chart_config: { title: "Approvals vs rejections" }, data: [{ name: "2026-01", approved: 3, rejected: 1 }, { name: "2026-02", approved: 5, rejected: 0 }] },
      },
    ]);
    expect(v.kind).toBe("trend");
    expect(v.kind === "trend" && v.series.map((s) => s.name)).toEqual(["Approved", "Rejected"]);
  });
});
