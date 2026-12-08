// In-memory session token store (never persisted in localStorage or sessionStorage)
let inMemoryToken: string | null = null;
let activeFacilityOverride: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setActiveFacilityId(facilityId: string | null): void {
  activeFacilityOverride = facilityId;
}

export function getActiveFacilityId(): string | null {
  return activeFacilityOverride;
}

export class ApiError extends Error {
  status: number;
  data?: Record<string, unknown>;
  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiRequest<T = unknown>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };

  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  if (activeFacilityOverride) {
    headers['X-Facility-Id'] = activeFacilityOverride;
  }

  const response = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    let errorData: Record<string, unknown> | undefined;
    let message = `Request failed (${response.status})`;
    if (contentType.includes('application/json')) {
      errorData = (await response.json()) as Record<string, unknown>;
      if (typeof errorData.error === 'string') {
        message = errorData.error;
      }
    }
    throw new ApiError(message, response.status, errorData);
  }

  if (contentType.includes('application/json')) {
    return (await response.json()) as T;
  }
  return undefined as T;
}

export async function downloadAuthenticatedFile(url: string, fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  if (activeFacilityOverride) {
    headers['X-Facility-Id'] = activeFacilityOverride;
  }

  const response = await fetch(url, { headers });
  if (!response.ok) {
    let msg = `Download failed (${response.status})`;
    try {
      const err = (await response.json()) as { error?: string };
      if (err.error) msg = err.error;
    } catch { /* ignore */ }
    throw new ApiError(msg, response.status);
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;

  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  link.download = match ? match[1] : fallbackFilename;

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
