/**
 * Determines whether Vercel Web Analytics (<Analytics />) should be mounted.
 * In keyabroad-admin, Vercel Web Analytics is disabled at the Vercel project level
 * (webAnalytics.enabledAt === null), which causes @vercel/analytics to request
 * /<deployment-hash>/script.js and receive a 404 text/html response on every load.
 * Set NEXT_PUBLIC_ENABLE_VERCEL_ANALYTICS=true only after enabling Web Analytics in Vercel.
 */
export function isVercelAnalyticsEnabled(envFlag?: string | null): boolean {
  return envFlag?.trim().toLowerCase() === "true";
}
