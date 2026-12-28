import { NextResponse } from 'next/server';
import { requireAuthenticatedUser, handleApiError } from '@/lib/auth/authorization';
import { z } from 'zod';

const NotifySchema = z.object({
  to_email: z.string().email().optional().nullable(),
  to_phone: z.string().optional().nullable(),
  subject: z.string().min(1, "Subject is required"),
  message: z.string().min(1, "Message is required"),
  type: z.string().optional()
});

const rateLimitCache = new Map<string, { count: number, resetTime: number }>();
const RATE_LIMIT_WINDOW_MS = 60000;
const MAX_REQUESTS_PER_WINDOW = 10;

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const record = rateLimitCache.get(userId);
  if (!record || record.resetTime < now) {
    rateLimitCache.set(userId, { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (record.count >= MAX_REQUESTS_PER_WINDOW) {
    return false;
  }
  record.count += 1;
  return true;
}

export async function POST(req: Request) {
  try {
    // 1. Authentication & Staff Authorization
    const actor = await requireAuthenticatedUser();

    // 2. Rate Limiting
    if (!checkRateLimit(actor.authUserId)) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
    }

    // 4. Input Validation
    const body = await req.json();
    const parseResult = NotifySchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json({ error: 'Invalid input: ' + parseResult.error.message }, { status: 400 });
    }
    
    const { to_email, to_phone, subject, message } = parseResult.data;

    if (!to_email && !to_phone) {
      return NextResponse.json(
        { success: false, error: 'At least one recipient (to_email or to_phone) is required.' },
        { status: 400 }
      );
    }

    const delivery: {
      email?: { configured: boolean; delivered: boolean; error?: string };
      whatsapp?: { configured: boolean; delivered: boolean; error?: string };
    } = {};

    if (to_email) {
      const resendKey = process.env.RESEND_API_KEY;
      if (!resendKey) {
        delivery.email = {
          configured: false,
          delivered: false,
          error: 'RESEND_API_KEY is not configured.',
        };
      } else {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: process.env.RESEND_FROM_EMAIL || 'admissions@keyabroad.com',
            to: [to_email],
            subject,
            html: `<p>${message}</p>`,
          }),
        });
        if (!res.ok) {
          const errText = await res.text();
          delivery.email = { configured: true, delivered: false, error: errText || 'Resend delivery failed' };
        } else {
          delivery.email = { configured: true, delivered: true };
        }
      }
    }

    if (to_phone) {
      const twilioSid = process.env.TWILIO_ACCOUNT_SID;
      const twilioToken = process.env.TWILIO_AUTH_TOKEN;
      const twilioFrom = process.env.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886';
      if (!twilioSid || !twilioToken) {
        delivery.whatsapp = {
          configured: false,
          delivered: false,
          error: 'TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN is not configured.',
        };
      } else {
        const form = new URLSearchParams({
          Body: message,
          From: twilioFrom,
          To: to_phone.startsWith('whatsapp:') ? to_phone : `whatsapp:${to_phone}`,
        });
        const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        });
        if (!res.ok) {
          const errText = await res.text();
          delivery.whatsapp = { configured: true, delivered: false, error: errText || 'Twilio delivery failed' };
        } else {
          delivery.whatsapp = { configured: true, delivered: true };
        }
      }
    }

    const results = Object.values(delivery);
    const anyDelivered = results.some((r) => r.delivered);
    const anyConfigured = results.some((r) => r.configured);

    if (!anyConfigured) {
      return NextResponse.json(
        {
          success: false,
          error: 'Notification provider not configured (missing RESEND_API_KEY / TWILIO credentials).',
          delivery,
        },
        { status: 503 }
      );
    }

    return NextResponse.json(
      {
        success: anyDelivered,
        delivery,
      },
      { status: anyDelivered ? 200 : 502 }
    );
  } catch (error: unknown) {
    return handleApiError(error);
  }
}
