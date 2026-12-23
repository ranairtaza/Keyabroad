import { createBrowserClient } from '@supabase/ssr'
import type { Database } from '../db'

let browserClient: ReturnType<typeof createBrowserClient<Database>> | undefined

export function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

  if (typeof window === 'undefined') {
    return createBrowserClient<Database>(url, publishableKey)
  }

  if (!browserClient) {
    browserClient = createBrowserClient<Database>(url, publishableKey)
  }

  return browserClient
}
