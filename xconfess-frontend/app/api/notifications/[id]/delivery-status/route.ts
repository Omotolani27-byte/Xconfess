import { createApiErrorResponse } from '@/lib/apiErrorHandler';
import {
  getSessionAuthorization,
  resolveBackendRoute,
} from '@/app/lib/api/proxy';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = request.headers.get('X-Correlation-ID') || 'unknown';
  try {
    const { id } = await context.params;
    const backend = resolveBackendRoute(
      request,
      `/notifications/${encodeURIComponent(id)}/delivery-status`,
    );
    const authorization = getSessionAuthorization(request);
    const response = await fetch(backend.url, {
      headers: {
        'X-Correlation-ID': correlationId,
        ...(authorization ? { Authorization: authorization } : {}),
      },
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return createApiErrorResponse(error, {
        status: response.status,
        upstreamResponse: response,
        correlationId,
        route: 'GET /api/notifications/[id]/delivery-status',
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
      route: 'GET /api/notifications/[id]/delivery-status',
    });
  }
}
