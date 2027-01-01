export interface RelatedDocumentType {
  name?: string | null;
  category?: string | null;
}

export interface RelatedStudent {
  id?: string;
  name?: string | null;
  user_id?: string | null;
  email?: string | null;
  ticket_number?: string | null;
}

export interface StudentDocumentQueueRow {
  id: string;
  file_name?: string | null;
  storage_path: string;
  verification_status: string;
  rejection_reason?: string | null;
  created_at?: string | null;
  document_types?: RelatedDocumentType | RelatedDocumentType[] | null;
  students?: RelatedStudent | RelatedStudent[] | null;
}

/**
 * Verified PostgREST select clause matching live public.student_documents, public.document_types, and public.students (uses students.name, never full_name).
 */
export const STUDENT_DOCUMENTS_QUEUE_SELECT = `
  id,
  file_name,
  storage_path,
  verification_status,
  rejection_reason,
  created_at,
  document_types(name, category),
  students(id, name, user_id, email, ticket_number)
`;

function unwrapRelation<T>(rel: T | T[] | null | undefined): T | null {
  if (!rel) return null;
  if (Array.isArray(rel)) return rel[0] ?? null;
  return rel;
}

export function getDocumentTypeName(doc: Pick<StudentDocumentQueueRow, "document_types">): string {
  const docType = unwrapRelation(doc.document_types);
  const name = docType?.name?.trim();
  return name ? name : "Unnamed Document";
}

export function getStudentDisplayName(doc: Pick<StudentDocumentQueueRow, "students">): string {
  const student = unwrapRelation(doc.students);
  const name = student?.name?.trim();
  if (name) return name;
  const ticket = student?.ticket_number?.trim();
  if (ticket) return `Student (${ticket})`;
  return "Unknown Student";
}

export function formatDocumentUploadDate(createdAt: string | null | undefined): string {
  if (!createdAt) return "Unknown date";
  const parsed = new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) return "Unknown date";
  return parsed.toLocaleDateString();
}

export function buildDocumentVerificationUpdate(
  status: "verified" | "rejected",
  rejectionReason?: string,
  nowIso: string = new Date().toISOString()
) {
  return {
    verification_status: status,
    verified_at: nowIso,
    rejection_reason: status === "rejected" ? rejectionReason?.trim() || null : null,
  };
}
