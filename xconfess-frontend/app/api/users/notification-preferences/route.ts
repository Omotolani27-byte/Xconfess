import { createApiErrorResponse } from '@/lib/apiErrorHandler';
import {
  getSessionAuthorization,
  resolveBackendRoute,
} from '@/app/lib/api/proxy';

async function forward(request: Request, method: 'GET' | 'PATCH') {
  const correlationId = request.headers.get('X-Correlation-ID') || 'unknown';
  try {
    const backend = resolveBackendRoute(request, '/users/notification-preferences');
    const authorization = getSessionAuthorization(request);
    const response = await fetch(backend.url, {
      method,
      headers: {
        'X-Correlation-ID': correlationId,
        ...(authorization ? { Authorization: authorization } : {}),
        ...(method === 'PATCH' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'PATCH' ? { body: await request.text() } : {}),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return createApiErrorResponse(error, {
        status: response.status,
        upstreamResponse: response,
        correlationId,
        route: `${method} /api/users/notification-preferences`,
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
      route: `${method} /api/users/notification-preferences`,
    });
  }
}

export const GET = (request: Request) => forward(request, 'GET');
export const PATCH = (request: Request) => forward(request, 'PATCH');
