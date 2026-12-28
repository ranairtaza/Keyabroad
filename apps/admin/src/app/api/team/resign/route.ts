import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireAnyRole, handleApiError } from '@/lib/auth/authorization';

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) {
    throw new Error('Server configuration error: SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY is missing.');
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function POST(req: Request) {
  try {
    await requireAnyRole(['owner', 'admin', 'operations head']);
    const supabaseAdmin = getAdminClient();

    const { employeeId, worked_from, worked_to } = await req.json();
    if (!employeeId) return NextResponse.json({ error: 'Missing employeeId' }, { status: 400 });

    const { error } = await supabaseAdmin
      .from('team_members')
      .update({ status: 'resigned', worked_from, worked_to })
      .eq('id', employeeId);

    if (error) throw error;

    return NextResponse.json({ message: 'Employee resigned successfully' });
  } catch (error: any) {
    return handleApiError(error);
  }
}
