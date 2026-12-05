import { describe, expect, it } from "vitest";
import { docTypeMatches, documentSituation, whoRequires } from "../../supabase/functions/_shared/chat/agentPipelines";
import { buildActions, buildConfirm, buildVisuals, situationDetail } from "../../supabase/functions/_shared/chat/agentUi";

const NOW = new Date("2026-12-05T12:00:00Z");
const req = (id: string, created_at: string, extra: Record<string, unknown> = {}) => ({ id, status: "pending", created_at, due_date: null, ...extra });
const up = (id: string, request_id: string, status: string, created_at: string, expiration_date: string | null = null) => ({ id, request_id, status, created_at, expiration_date, version: 1 });

describe("docTypeMatches", () => {
  it("matches the same document under different spellings", () => {
    expect(docTypeMatches("Business License", "business_license")).toBe(true);
    expect(docTypeMatches("Allergen Control Statement", "allergen control statement")).toBe(true);
    expect(docTypeMatches("SQF Certificate", "SQF")).toBe(true);
    expect(docTypeMatches("Insurance Certificate", "Business License")).toBe(false);
    expect(docTypeMatches("", "x")).toBe(false);
  });
});

describe("documentSituation", () => {
  it("never requested", () => {
    expect(documentSituation([], [], NOW).state).toBe("none");
  });
  it("open request waiting on the supplier, with overdue days", () => {
    const s = documentSituation([req("r1", "2026-11-01T00:00:00Z", { due_date: "2026-11-15" })], [], NOW);
    expect(s.state).toBe("requested");
    expect(s.open_request).toMatchObject({ id: "r1", requested_on: "2026-11-01", days_overdue: 20, has_rejected_upload: false });
  });
  it("a file waiting for review wins", () => {
    const s = documentSituation([req("r1", "2026-11-01T00:00:00Z", { status: "submitted" })], [up("u1", "r1", "pending_review", "2026-11-10T00:00:00Z")], NOW);
    expect(s.state).toBe("in_review");
  });
  it("approved and current, expiring, expired", () => {
    const r = [req("r1", "2026-01-01T00:00:00Z", { status: "approved" })];
    expect(documentSituation(r, [up("u1", "r1", "approved", "2026-01-05T00:00:00Z", "2027-12-01")], NOW).state).toBe("approved");
    const exp = documentSituation(r, [up("u1", "r1", "approved", "2026-01-05T00:00:00Z", "2026-12-25")], NOW);
    expect(exp.state).toBe("expiring");
    expect(exp.approved_document?.days_left).toBe(20);
    expect(documentSituation(r, [up("u1", "r1", "approved", "2026-01-05T00:00:00Z", "2026-11-01")], NOW).state).toBe("expired");
  });
  it("a renewal already requested after the approved copy counts as requested", () => {
    const s = documentSituation(
      [req("r1", "2026-01-01T00:00:00Z", { status: "approved" }), req("r2", "2026-11-20T00:00:00Z")],
      [up("u1", "r1", "approved", "2026-01-05T00:00:00Z", "2026-12-20")],
      NOW,
    );
    expect(s.state).toBe("requested");
    expect(s.open_request?.id).toBe("r2");
    expect(s.approved_document?.request_id).toBe("r1");
  });
  it("superseded requests are not open; rejected with nothing open is rejected", () => {
    const s = documentSituation([req("r1", "2026-10-01T00:00:00Z", { fulfillment_status: "superseded" })], [], NOW);
    expect(s.state).toBe("none");
    const rj = documentSituation([req("r1", "2026-10-01T00:00:00Z", { status: "rejected" })], [up("u1", "r1", "rejected", "2026-10-05T00:00:00Z")], NOW);
    expect(rj.state).toBe("rejected");
  });
  it("an open request with a rejected file is still requested, flagged", () => {
    const s = documentSituation([req("r1", "2026-10-01T00:00:00Z")], [up("u1", "r1", "rejected", "2026-10-05T00:00:00Z")], NOW);
    expect(s.state).toBe("requested");
    expect(s.open_request?.has_rejected_upload).toBe(true);
  });
});

describe("whoRequires", () => {
  it("names default requirements and frameworks", () => {
    expect(
      whoRequires("Business License", [{ document_type: "business_license" }], [{ code: "SQF", name: "Business licence copy", document_type: "business_license" }]),
    ).toEqual(["Your default requirements", "SQF"]);
    expect(whoRequires("Allergen Control Statement", [{ document_type: "business_license" }], [])).toEqual([]);
  });
});

describe("agentUi: document status", () => {
  const run = {
    name: "check_document_status",
    args: {},
    result: {
      success: true,
      supplier: { id: "s1", name: "Test Client" },
      results: [
        { document_type: "Allergen Control Statement", state: "none", required_by: [], template: null },
        { document_type: "Business License", state: "requested", required_by: ["Your default requirements"], open_request: { requested_on: "2026-12-05", due_date: "2026-12-19", days_overdue: 0 } },
        { document_type: "Insurance Certificate", state: "expiring", required_by: ["Your default requirements"], approved_document: { expiration_date: "2026-12-25", days_left: 20 } },
      ],
    },
  };
  it("draws one row per document with a plain detail line", () => {
    const [v] = buildVisuals([run]);
    expect(v.kind).toBe("docstatus");
    if (v.kind !== "docstatus") return;
    expect(v.rows.map((r) => r.state)).toEqual(["none", "requested", "expiring"]);
    expect(v.rows[1].detail).toBe("Requested Dec 5, 2026 · due Dec 19, 2026");
    expect(v.rows[2].detail).toBe("Approved · expires Dec 25, 2026 · 20 days left");
  });
  it("offers request, reminder and renewal for the matching documents", () => {
    const acts = buildActions([run]);
    expect(acts[0]).toMatchObject({ id: "ds-request", style: "primary" });
    expect(acts.find((a) => a.id === "ds-remind")?.prompt).toContain("Business License");
    expect(acts.find((a) => a.id === "ds-renew")?.prompt).toContain("new version");
  });
  it("explains in-review and approved without an expiry", () => {
    expect(situationDetail({ state: "in_review", latest_document: { uploaded_on: "2026-12-01" } })).toBe("Uploaded Dec 1, 2026 · waiting for your review");
    expect(situationDetail({ state: "approved", approved_document: { expiration_date: null } })).toBe("Approved · no expiry date on file");
  });
  it("asks before sending a reminder", () => {
    const preview = { name: "send_request_reminder", args: {}, result: { requires_confirmation: true, confirm_kind: "send_request_reminder", supplier: { name: "Test Client" }, recipient_count: 2, items: [{ document_type: "Business License", requested_on: "2026-12-05", due_date: null, days_overdue: 0 }] } };
    expect(buildConfirm(null, [preview])).toEqual({ label: "Send this reminder to Test Client?", yes: "Yes, send it", no: "Not now" });
    expect(buildVisuals([preview])[0].kind).toBe("docstatus");
  });
  it("turns a skipped duplicate into remind / new-version choices", () => {
    const acts = buildActions([{ name: "create_document_request", args: {}, result: { success: false, needs_decision: true, supplier_name: "Test Client", skipped: [{ document_type: "Business License", state: "requested" }, { document_type: "Insurance", state: "approved" }] } }]);
    expect(acts.map((a) => a.id)).toEqual(["ds-remind", "ds-newver"]);
  });
});
