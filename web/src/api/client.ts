import { apiUrl } from '../config/env'

class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

function getToken(): string | null {
  return localStorage.getItem('token')
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers as Record<string, string>), ...authHeaders() }
  if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json'

  const res = await fetch(`${apiUrl}/api${path}`, { ...options, headers })
  const text = await res.text()
  const data: unknown = text ? JSON.parse(text) : null

  if (!res.ok) {
    const body = data as { error?: string; message?: string } | null
    if (res.status === 401 && getToken()) {
      localStorage.removeItem('token')
      localStorage.removeItem('user')
    }
    throw new ApiError(res.status, body?.error || 'error', body?.message || 'Erro inesperado')
  }
  return data as T
}

export async function apiUpload<T>(path: string, body: FormData): Promise<T> {
  const res = await fetch(`${apiUrl}/api${path}`, { method: 'POST', headers: authHeaders(), body })
  const data: unknown = await res.json()
  if (!res.ok) {
    const parsed = data as { error?: string; message?: string }
    throw new ApiError(res.status, parsed?.error || 'error', parsed?.message || 'Falha no upload')
  }
  return data as T
}

export async function apiDownload(path: string): Promise<Blob> {
  const res = await fetch(`${apiUrl}/api${path}`, { headers: authHeaders() })
  if (!res.ok) throw new ApiError(res.status, 'error', 'Não foi possível baixar o anexo')
  return res.blob()
}
