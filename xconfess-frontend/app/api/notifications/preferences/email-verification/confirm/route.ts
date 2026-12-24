import { createApiErrorResponse } from '@/lib/apiErrorHandler';
import {
  getSessionAuthorization,
  resolveBackendRoute,
} from '@/app/lib/api/proxy';

export async function POST(request: Request) {
  const correlationId = request.headers.get('X-Correlation-ID') || 'unknown';
  try {
    const backend = resolveBackendRoute(
      request,
      '/notifications/preferences/email-verification/confirm',
    );
    const authorization = getSessionAuthorization(request);
    const response = await fetch(backend.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Correlation-ID': correlationId,
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: await request.text(),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return createApiErrorResponse(error, {
        status: response.status,
        upstreamResponse: response,
        correlationId,
        route: 'POST /api/notifications/preferences/email-verification/confirm',
      });
    }
    return new Response(await response.text(), {
      status: response.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    return createApiErrorResponse(error, {
      status: 500,
      correlationId,
      route: 'POST /api/notifications/preferences/email-verification/confirm',
    });
  }
}
