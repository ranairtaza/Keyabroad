export interface UniversityRecord {
  id: string;
  name: string;
  country: string | null;
  tuition_fee: number | null;
  min_ielts: number | null;
  min_pte: number | null;
  subjects_offered: string[] | null;
  intakes: string[] | null;
  gpa_requirement: string | null;
  work_rights: string | null;
}

export interface CourseMatcherFilters {
  country: string;
  budget: number | "";
  subject: string;
  ielts: number | "";
  pte: number | "";
}

/**
 * Formats a nullable university tuition fee safely.
 * Returns "Not specified" when null, undefined, or NaN; preserves locale number formatting for 0 and positive values.
 */
export function formatTuitionFee(tuitionFee: number | null | undefined): string {
  if (tuitionFee === null || tuitionFee === undefined || typeof tuitionFee !== "number" || Number.isNaN(tuitionFee)) {
    return "Not specified";
  }
  return `$${tuitionFee.toLocaleString("en-US")}`;
}

/**
 * Safely filters university records even when nullable DB columns (tuition_fee, min_ielts, min_pte, subjects_offered, country) are null.
 */
export function filterUniversities(
  universities: UniversityRecord[],
  filters: CourseMatcherFilters
): UniversityRecord[] {
  const { country, budget, subject, ielts, pte } = filters;
  const normalizedSubject = subject.trim().toLowerCase();

  return universities.filter((u) => {
    if (country !== "All" && (u.country || "") !== country) return false;
    if (budget !== "") {
      if (u.tuition_fee === null || u.tuition_fee === undefined || Number.isNaN(u.tuition_fee)) return false;
      if (u.tuition_fee > Number(budget)) return false;
    }
    if (ielts !== "") {
      if (u.min_ielts === null || u.min_ielts === undefined || Number.isNaN(u.min_ielts)) return false;
      if (u.min_ielts > Number(ielts)) return false;
    }
    if (pte !== "") {
      if (u.min_pte === null || u.min_pte === undefined || Number.isNaN(u.min_pte)) return false;
      if (u.min_pte > Number(pte)) return false;
    }
    if (normalizedSubject !== "") {
      const subjects = Array.isArray(u.subjects_offered) ? u.subjects_offered : [];
      const matchesSubject = subjects.some(
        (sub) => typeof sub === "string" && sub.toLowerCase().includes(normalizedSubject)
      );
      if (!matchesSubject) return false;
    }
    return true;
  });
}

/**
 * Builds the AI matcher requirements prompt safely when optional/nullable columns are null.
 */
export function buildUniversityRequirementsPrompt(uni: UniversityRecord): string {
  const subjects = Array.isArray(uni.subjects_offered) && uni.subjects_offered.length > 0
    ? uni.subjects_offered.join(", ")
    : "Not specified";
  const intakes = Array.isArray(uni.intakes) && uni.intakes.length > 0
    ? uni.intakes.join(", ")
    : "N/A";

  return `Tuition Fee: ${formatTuitionFee(uni.tuition_fee)}
Minimum IELTS: ${uni.min_ielts ?? "Not specified"}
Minimum PTE: ${uni.min_pte ?? "Not specified"}
Subjects Offered: ${subjects}
Intakes: ${intakes}
GPA Required: ${uni.gpa_requirement || "N/A"}
Work Rights: ${uni.work_rights || "N/A"}`;
}
