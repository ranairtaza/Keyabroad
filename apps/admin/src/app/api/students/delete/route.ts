import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireAnyRole, handleApiError } from '@/lib/auth/authorization';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';

function getAdminClient() {
  const adminKey =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!adminKey) {
    throw new Error(
      'Server configuration error: SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY is missing.'
    );
  }
  return createClient(supabaseUrl, adminKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * POST /api/students/delete
 * Protected endpoint for deleting one or more student records by ID.
 * Restricted to authenticated 'owner' and 'admin' roles.
 */
export async function POST(request: Request) {
  try {
    await requireAnyRole(['owner', 'admin', 'operations head']);
    const supabaseAdmin = getAdminClient();

    const body = await request.json();
    const rawIds: unknown[] = Array.isArray(body?.ids)
      ? body.ids
      : body?.id
        ? [body.id]
        : [];

    const targetIds = Array.from(
      new Set(
        rawIds
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .filter(Boolean)
      )
    );

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: 'At least one student id is required.' },
        { status: 400 }
      );
    }

    if (targetIds.length > 500) {
      return NextResponse.json(
        { error: 'Cannot delete more than 500 student records in a single request.' },
        { status: 400 }
      );
    }

    const { data, error: deleteError } = await supabaseAdmin
      .from('students')
      .delete()
      .in('id', targetIds)
      .select('id');

    if (deleteError) {
      return NextResponse.json(
        { error: `Failed to delete student record(s): ${deleteError.message}` },
        { status: 500 }
      );
    }

    const deletedIds = (data ?? []).map((row) => row.id);

    return NextResponse.json({
      success: true,
      deletedCount: deletedIds.length,
      deletedIds,
    });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
