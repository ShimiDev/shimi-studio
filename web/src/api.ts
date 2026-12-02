// עטיפה קטנה ל-fetch: כל שגיאה מהשרת חוזרת כהודעה בעברית
import { busy } from './busy'

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

async function req<T>(method: string, path: string, data?: unknown): Promise<T> {
  let res: Response
  try {
    res = await busy.track(fetch(`/api${path}`, {
      method,
      headers: data !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: data !== undefined ? JSON.stringify(data) : undefined,
      credentials: 'same-origin',
    }), method !== 'GET')
  } catch {
    throw new ApiError('אין חיבור לאינטרנט', 0)
  }
  const json = await res.json().catch(() => null)
  // החיבור פג או נותק: מחזירים למסך הכניסה
  if (res.status === 401 && (json as { login?: boolean } | null)?.login) dispatchEvent(new Event('auth:required'))
  if (!res.ok) throw new ApiError((json as { error?: string } | null)?.error ?? 'משהו השתבש', res.status)
  return json as T
}

export const api = {
  get: <T>(p: string) => req<T>('GET', p),
  post: <T>(p: string, d?: unknown) => req<T>('POST', p, d ?? {}),
  patch: <T>(p: string, d: unknown) => req<T>('PATCH', p, d),
  put: <T>(p: string, d: unknown) => req<T>('PUT', p, d),
  del: <T>(p: string) => req<T>('DELETE', p),
}
