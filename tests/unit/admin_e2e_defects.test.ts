import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  formatTuitionFee,
  filterUniversities,
  buildUniversityRequirementsPrompt,
  type UniversityRecord,
} from "../../apps/admin/src/app/course-matcher/utils";
import {
  STUDENT_DOCUMENTS_QUEUE_SELECT,
  getDocumentTypeName,
  getStudentDisplayName,
  formatDocumentUploadDate,
  buildDocumentVerificationUpdate,
} from "../../apps/admin/src/app/crm/documents/utils";
import { isVercelAnalyticsEnabled } from "../../apps/admin/src/lib/analytics-config";

describe("Preview E2E Defect Regressions (DEF-01, DEF-02, DEF-03)", () => {
  describe("DEF-01 — Course Matcher nullable tuition_fee & fields", () => {
    it("displays 'Not specified' when tuition_fee is null, undefined, or NaN", () => {
      expect(formatTuitionFee(null)).toBe("Not specified");
      expect(formatTuitionFee(undefined)).toBe("Not specified");
      expect(formatTuitionFee(Number.NaN)).toBe("Not specified");
    });

    it("preserves number formatting for zero and valid positive tuition values", () => {
      expect(formatTuitionFee(0)).toBe("$0");
      expect(formatTuitionFee(18500)).toBe("$18,500");
      expect(formatTuitionFee(25000)).toBe("$25,000");
    });

    it("filters universities safely when nullable fields are null", () => {
      const records: UniversityRecord[] = [
        {
          id: "u-null",
          name: "Nullable University",
          country: null,
          tuition_fee: null,
          min_ielts: null,
          min_pte: null,
          subjects_offered: null,
          intakes: null,
          gpa_requirement: null,
          work_rights: null,
        },
        {
          id: "u-zero",
          name: "Public Free University",
          country: "Germany",
          tuition_fee: 0,
          min_ielts: 6.0,
          min_pte: 55,
          subjects_offered: ["Computer Science", "Data Science"],
          intakes: ["Oct"],
          gpa_requirement: "2.5",
          work_rights: "18 Months",
        },
        {
          id: "u-paid",
          name: "Aston University",
          country: "UK",
          tuition_fee: 19500,
          min_ielts: 6.5,
          min_pte: 60,
          subjects_offered: ["Business", "Engineering"],
          intakes: ["Sep", "Jan"],
          gpa_requirement: "2.8",
          work_rights: "2 Years",
        },
      ];

      // Default filters include all rows without crashing on nulls
      expect(
        filterUniversities(records, {
          country: "All",
          budget: "",
          subject: "",
          ielts: "",
          pte: "",
        }).map((u) => u.id)
      ).toEqual(["u-null", "u-zero", "u-paid"]);

      // Budget filter excludes null tuition rather than treating null <= budget
      expect(
        filterUniversities(records, {
          country: "All",
          budget: 20000,
          subject: "",
          ielts: "",
          pte: "",
        }).map((u) => u.id)
      ).toEqual(["u-zero", "u-paid"]);

      // Subject filter safely skips null subjects_offered without crashing
      expect(
        filterUniversities(records, {
          country: "All",
          budget: "",
          subject: "computer",
          ielts: "",
          pte: "",
        }).map((u) => u.id)
      ).toEqual(["u-zero"]);
    });

    it("builds AI requirements prompt safely when optional columns are null", () => {
      const prompt = buildUniversityRequirementsPrompt({
        id: "u-null",
        name: "Nullable University",
        country: null,
        tuition_fee: null,
        min_ielts: null,
        min_pte: null,
        subjects_offered: null,
        intakes: null,
        gpa_requirement: null,
        work_rights: null,
      });

      expect(prompt).toContain("Tuition Fee: Not specified");
      expect(prompt).toContain("Subjects Offered: Not specified");
      expect(prompt).not.toContain("$null");
    });
  });

  describe("DEF-02 — CRM Documents verified PostgREST schema & safe relations", () => {
    it("uses verified students(id, name, user_id, ...) columns and never references non-existent full_name", () => {
      expect(STUDENT_DOCUMENTS_QUEUE_SELECT).toContain("document_types(name, category)");
      expect(STUDENT_DOCUMENTS_QUEUE_SELECT).toContain("students(id, name, user_id");
      expect(STUDENT_DOCUMENTS_QUEUE_SELECT).not.toContain("full_name");
    });

    it("handles object, array, and missing related records safely", () => {
      expect(getDocumentTypeName({ document_types: { name: "Passport" } })).toBe("Passport");
      expect(getDocumentTypeName({ document_types: [{ name: "IELTS / PTE" }] })).toBe("IELTS / PTE");
      expect(getDocumentTypeName({ document_types: null })).toBe("Unnamed Document");

      expect(getStudentDisplayName({ students: { name: "Ramsha" } })).toBe("Ramsha");
      expect(getStudentDisplayName({ students: [{ name: "Tehreem Aslam" }] })).toBe("Tehreem Aslam");
      expect(getStudentDisplayName({ students: { name: "", ticket_number: "STU-1001" } })).toBe(
        "Student (STU-1001)"
      );
      expect(getStudentDisplayName({ students: null })).toBe("Unknown Student");

      expect(formatDocumentUploadDate(null)).toBe("Unknown date");
      expect(formatDocumentUploadDate("not-a-date")).toBe("Unknown date");
      expect(formatDocumentUploadDate("2026-12-30T08:00:00.000Z")).not.toBe("Unknown date");
    });

    it("persists trimmed rejection_reason on rejection and clears it on verification", () => {
      const fixedNow = "2026-12-30T10:00:00.000Z";
      expect(buildDocumentVerificationUpdate("rejected", "  Blurry scan  ", fixedNow)).toEqual({
        verification_status: "rejected",
        verified_at: fixedNow,
        rejection_reason: "Blurry scan",
      });

      expect(buildDocumentVerificationUpdate("verified", "ignored", fixedNow)).toEqual({
        verification_status: "verified",
        verified_at: fixedNow,
        rejection_reason: null,
      });
    });
  });

  describe("DEF-03 — Vercel Analytics conditional mounting", () => {
    it("disables Vercel Analytics by default when NEXT_PUBLIC_ENABLE_VERCEL_ANALYTICS is unset", () => {
      expect(isVercelAnalyticsEnabled(undefined)).toBe(false);
      expect(isVercelAnalyticsEnabled("")).toBe(false);
      expect(isVercelAnalyticsEnabled("false")).toBe(false);
      expect(isVercelAnalyticsEnabled("true")).toBe(true);
      expect(isVercelAnalyticsEnabled(" TRUE ")).toBe(true);
    });

    it("gates <Analytics /> in apps/admin/src/app/layout.tsx behind isVercelAnalyticsEnabled", () => {
      const layoutPath = path.resolve(
        __dirname,
        "../../apps/admin/src/app/layout.tsx"
      );
      const source = fs.readFileSync(layoutPath, "utf8");
      expect(source).toContain("isVercelAnalyticsEnabled(process.env.NEXT_PUBLIC_ENABLE_VERCEL_ANALYTICS)");
    });
  });
});
