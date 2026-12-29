import { NextResponse, type NextRequest } from 'next/server'
import { createClient as createSupabaseAdmin } from '@supabase/supabase-js'
import { updateSession } from '@keyabroad/auth/middleware'
import { STAFF_ROLES } from '@keyabroad/database'

const STAFF_ROLES_SET = new Set<string>(STAFF_ROLES.map((r) => r.toLowerCase()))
const BLOCKED_PORTAL_ROLES = new Set(['student', 'applicant', 'guest', 'anonymous'])

function isAllowedStaffRole(value: string | null | undefined): boolean {
  if (!value) return false
  const normalized = value.trim().toLowerCase()
  if (!normalized || BLOCKED_PORTAL_ROLES.has(normalized)) return false
  return STAFF_ROLES_SET.has(normalized)
}

async function verifyAuthorizedStaff(
  user: { id: string; email?: string | null },
  supabase: any
): Promise<boolean> {
  // 1. Check user-scoped profiles row first (respects RLS)
  if (supabase) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, staff_role')
      .eq('id', user.id)
      .maybeSingle()

    const normRole = profile?.role?.trim().toLowerCase()
    const normStaffRole = profile?.staff_role?.trim().toLowerCase()

    if (normRole && BLOCKED_PORTAL_ROLES.has(normRole) && !isAllowedStaffRole(normStaffRole)) {
      return false
    }
    if (isAllowedStaffRole(normStaffRole) || isAllowedStaffRole(normRole)) {
      return true
    }
  }

  // 2. Fallback to privileged server check across profiles & active team_members
  //    (handles employees whose canonical title lives in team_members, e.g. "Operations Head", "CEO/Founder", "Accountant")
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const adminKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !adminKey) {
    return false
  }

  const adminClient = createSupabaseAdmin(supabaseUrl, adminKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { data: adminProfile } = await adminClient
    .from('profiles')
    .select('role, staff_role, is_active')
    .eq('id', user.id)
    .maybeSingle()

  if (adminProfile && adminProfile.is_active === false) {
    return false
  }

  const adminNormRole = adminProfile?.role?.trim().toLowerCase()
  const adminNormStaffRole = adminProfile?.staff_role?.trim().toLowerCase()
  if (isAllowedStaffRole(adminNormStaffRole) || isAllowedStaffRole(adminNormRole)) {
    return true
  }

  let { data: teamMember } = await adminClient
    .from('team_members')
    .select('id, role, status')
    .eq('auth_user_id', user.id)
    .maybeSingle()

  if (!teamMember && user.email) {
    const { data: byEmail } = await adminClient
      .from('team_members')
      .select('id, role, status')
      .ilike('email', user.email)
      .maybeSingle()
    teamMember = byEmail
  }

  if (!teamMember) {
    return false
  }

  const memberStatus = (teamMember.status || 'active').trim().toLowerCase()
  if (memberStatus === 'resigned' || memberStatus === 'inactive' || memberStatus === 'terminated') {
    return false
  }

  const memberRole = (teamMember.role || '').trim().toLowerCase()
  return Boolean(memberRole) && !BLOCKED_PORTAL_ROLES.has(memberRole)
}

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname

  // 0. Bypass Vercel instrumentation & static script/style assets before session check
  if (
    path.startsWith('/_vercel') ||
    /\.(?:js|mjs|css|map|ico|woff|woff2|ttf|eot|txt|xml|webmanifest)$/i.test(path)
  ) {
    return NextResponse.next()
  }

  const { supabaseResponse, user, supabase } = await updateSession(request)

  // 1. If already authenticated & authorized staff visits /login, send straight to /
  if (path.startsWith('/login')) {
    if (user && (await verifyAuthorizedStaff(user, supabase))) {
      const url = request.nextUrl.clone()
      url.pathname = '/'
      return NextResponse.redirect(url)
    }
    return supabaseResponse
  }

  // 2. Allow other public routes
  if (
    path.startsWith('/auth') ||
    path.startsWith('/feedback') ||
    path.startsWith('/embed') ||
    path.startsWith('/api/health') ||
    path.startsWith('/api/leads/webhook') ||
    path.startsWith('/api/automations/webhook') ||
    path.startsWith('/api/biometrics/events')
  ) {
    return supabaseResponse
  }

  // 3. Require Authentication
  if (!user) {
    if (path.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  // 4. Strict RBAC Shield: Allowlist Authorized Staff Only
  const isAuthorized = await verifyAuthorizedStaff(user, supabase)
  if (!isAuthorized) {
    if (path.startsWith('/api/')) {
      return NextResponse.json(
        { error: 'Forbidden: Authorized staff role required.' },
        { status: 403 }
      )
    }
    return new NextResponse('Forbidden: You do not have permission to access the admin portal.', {
      status: 403,
    })
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|_vercel|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|js|mjs|css|map|woff|woff2)$).*)',
  ],
}
