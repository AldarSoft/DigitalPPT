import { useEffect, useState } from 'react'

export function useInvoiceExpired(expiresAt?: string | null) {
  const [now, setNow] = useState(() => Date.now())
  const deadline = expiresAt ? Date.parse(expiresAt) : 0

  useEffect(() => {
    if (!deadline || deadline <= now) return
    // A 30-day invoice exceeds the browser's maximum timeout.
    const delay = Math.min(deadline - Date.now(), 86_400_000)
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, delay))
    return () => window.clearTimeout(timer)
  }, [deadline, now])

  return Boolean(deadline && deadline <= now)
}
