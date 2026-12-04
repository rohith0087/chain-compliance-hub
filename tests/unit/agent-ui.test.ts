import { describe, expect, it } from "vitest";
import {
  buildActions,
  buildConfirm,
  buildVisuals,
  scoreSupplierRisk,
} from "../../supabase/functions/_shared/chat/agentUi";

const NOW = new Date("2026-12-04T12:00:00Z");
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString().slice(0, 10);

describe("scoreSupplierRisk", () => {
  const suppliers = [
    { id: "a", name: "Acme Mills" },
    { id: "b", name: "Blue River" },
    { id: "c", name: "Cedar Farms" },
  ];
  const docs = [
    { supplier_id: "a", status: "approved", expiration_date: days(-3) }, // expired
    { supplier_id: "a", status: "rejected", expiration_date: null },
    { supplier_id: "b", status: "approved", expiration_date: days(12) }, // expiring
    { supplier_id: "b", status: "approved", expiration_date: days(200) },
  ];
  const requests = [{ supplier_id: "a", status: "pending", due_date: days(-1) }];

  it("ranks the riskiest first with readable drivers", () => {
    const rows = scoreSupplierRisk(suppliers, docs, requests, NOW);
    expect(rows.map((r) => r.supplier_name)).toEqual(["Acme Mills", "Cedar Farms", "Blue River"]);
    expect(rows[0].risk_score).toBe(25 + 15 + 12);
    expect(rows[0].drivers).toContain("1 expired document");
    expect(rows[0].drivers).toContain("1 overdue request");
    // Nothing on file at all is still flagged.
    expect(rows[1].drivers).toContain("nothing approved on file");
    expect(rows[2]).toMatchObject({ risk_level: "Low", next_expiry: days(12) });
  });

  it("caps the score at 100", () => {
    const many = Array.from({ length: 10 }, () => ({ supplier_id: "a", status: "approved", expiration_date: days(-10) }));
    expect(scoreSupplierRisk([suppliers[0]], many, [], NOW)[0]).toMatchObject({ risk_score: 100, risk_level: "High" });
  });
});

describe("buildVisuals", () => {
  it("draws compliance tiles with a score ring", () => {
    const [v] = buildVisuals([
      {
        name: "get_compliance_metrics",
        args: {},
        result: { success: true, metrics: { total_documents: 10, approved: 7, pending: 2, rejected: 1, expired: 1, expiring_soon: 0, compliance_score: 70, total_suppliers: 4 } },
      },
    ]);
    expect(v.kind).toBe("tiles");
    if (v.kind !== "tiles") return;
    expect(v.score).toEqual({ value: 70, label: "approved", tone: "warn" });
    expect(v.split?.map((p) => p.label)).toEqual(["Approved", "Pending", "Rejected"]);
  });

  it("sorts the expiry runway soonest first and marks expired", () => {
    const [v] = buildVisuals(
      [
        {
          name: "query_documents",
          args: {},
          result: {
            success: true,
            documents: [
              { title: "SQF certificate", supplier_name: "Acme", expiration_date: days(40) },
              { title: "COI", supplier_name: "Blue", expiration_date: days(-2) },
              { title: "Allergen statement", supplier_name: "Acme", expiration_date: days(9) },
            ],
          },
        },
      ],
      NOW,
    );
    expect(v.kind).toBe("runway");
    if (v.kind !== "runway") return;
    expect(v.rows.map((r) => [r.label, r.tone])).toEqual([
      ["COI", "crit"],
      ["Allergen statement", "warn"],
      ["SQF certificate", "good"],
    ]);
  });

  it("builds the required-documents checklist from the full required list", () => {
    const [v] = buildVisuals([
      {
        name: "get_missing_required_documents",
        args: {},
        result: {
          success: true,
          supplier: { id: "a", name: "Acme" },
          required_documents: ["sqf_certificate", "coi", "w9"],
          missing_documents: ["w9"],
          total_required: 3,
          total_submitted: 2,
        },
      },
    ]);
    expect(v).toMatchObject({ kind: "checklist", done: 2, total: 3 });
    if (v.kind !== "checklist") return;
    expect(v.items).toEqual([
      { label: "SQF certificate", ok: true },
      { label: "COI", ok: true },
      { label: "W-9", ok: false },
    ]);
  });

  it("skips failed tools and charts with too little data", () => {
    expect(buildVisuals([{ name: "get_compliance_metrics", args: {}, result: { success: false } }])).toEqual([]);
    expect(buildVisuals([{ name: "get_document_timeseries", args: {}, result: { success: true, labels: ["a"], series: [{ name: "x", data: [1] }] } }])).toEqual([]);
  });

  it("scales COA analytes against their spec limit", () => {
    const [v] = buildVisuals([
      {
        name: "query_coa_data",
        args: {},
        result: {
          success: true,
          submissions: [
            { supplier: "Ok Co", lot: "1", product: "Flour", score: 95, result: "pass", flags: 0, analytes: [] },
            {
              supplier: "Bad Co",
              lot: "L2",
              product: "Paste",
              score: 40,
              result: "fail",
              flags: 2,
              analytes: [
                { name: "Lead", value: "0.15", status: "fail", spec_max: 0.1, unit: "mg/kg" },
                { name: "Salmonella", value: "ND", status: "pass", spec_max: 0, unit: "CFU/25g" },
              ],
            },
          ],
        },
      },
    ]);
    expect(v.kind).toBe("coa");
    if (v.kind !== "coa") return;
    expect(v.title).toBe("Bad Co · lot L2");
    expect(v.rows[0]).toMatchObject({ name: "Lead", tone: "crit", limit: "≤ 0.1 mg/kg" });
    expect(v.rows[0].ratio).toBeCloseTo(1.5);
    expect(v.rows[1]).toMatchObject({ ratio: 0, limit: "Must be absent", tone: "good" });
  });
});

describe("buildActions", () => {
  it("offers to request what's missing, as the one primary action", () => {
    const actions = buildActions([
      {
        name: "get_missing_required_documents",
        args: {},
        result: { success: true, supplier: { name: "Acme" }, missing_documents: ["w9", "coi"] },
      },
      {
        name: "query_documents",
        args: {},
        result: { success: true, documents: [{ title: "SQF", supplier_name: "Acme", expiration_date: days(5) }] },
      },
    ]);
    expect(actions.filter((a) => a.style === "primary")).toHaveLength(1);
    expect(actions[0]).toMatchObject({ id: "request-missing", label: "Request all 2 missing" });
    expect(actions[0].prompt).toContain("Acme");
    expect(actions.length).toBeLessThanOrEqual(4);
  });

  it("turns a risk ranking into next steps", () => {
    const rows = scoreSupplierRisk(
      [
        { id: "a", name: "Acme" },
        { id: "b", name: "Blue" },
      ],
      [],
      [],
      NOW,
    );
    const actions = buildActions([{ name: "rank_supplier_risk", args: {}, result: { success: true, suppliers: rows } }]);
    expect(actions.map((a) => a.id)).toEqual(["risk-top-gaps", "risk-email-top", "open-suppliers"]);
    expect(actions[2].open).toEqual({ type: "tab", tab: "suppliers" });
  });
});

describe("buildConfirm", () => {
  it("asks before a write that is waiting on a yes", () => {
    expect(buildConfirm({ type: "create_document_request", awaitingConfirmation: true }, [])).toEqual({
      label: "Create this request?",
      yes: "Yes, go ahead",
      no: "Not now",
    });
    expect(buildConfirm({ type: "create_document_request", awaitingConfirmation: false }, [])).toBeUndefined();
    expect(buildConfirm(null, [{ name: "draft_generic_email", args: {}, result: { requires_confirmation: true } }])?.yes).toBe("Yes, send it");
  });
});
