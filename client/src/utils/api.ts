/**
 * API utility for handling fetch requests with automatic auth error handling
 */

interface FetchOptions extends RequestInit {
  headers?: Record<string, string>;
}

/**
 * Custom fetch wrapper that automatically handles 401 errors
 * and redirects to login when the token is missing/expired. 403 (wrong role)
 * is passed through to the caller; it must not end the session.
 */
export async function apiFetch(url: string, options: FetchOptions = {}): Promise<Response> {
  // Send the stored token unless the caller set its own Authorization header.
  const token = localStorage.getItem('token');
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers };
  const response = await fetch(url, { ...options, headers });

  // 401 Unauthorized - token expired or invalid. Only a request that carried a
  // token can have an expired session; an anonymous 401 (e.g. on /login) must
  // not redirect, or the page reloads forever.
  const sentAuth = 'Authorization' in headers;
  if (response.status === 401 && sentAuth) {
    // Clear auth data
    localStorage.removeItem('token');
    localStorage.removeItem('user');

    // Redirect to login page
    window.location.href = '/login';

    // Throw error to stop further processing
    throw new Error('Session expired. Please login again.');
  }

  return response;
}

/**
 * Helper to create Authorization header with token
 */
export function getAuthHeaders(token: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  return headers;
}
