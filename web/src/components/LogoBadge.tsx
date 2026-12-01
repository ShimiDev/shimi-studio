// תג עגול עם הלוגו של הלקוח, ליד השם. בלי לוגו לא מוצג כלום.
export function LogoBadge({ c, size = 22 }: { c: { id: string; name: string; logo_at?: string | null }; size?: number }) {
  if (!c.logo_at) return null
  return <img className="logo-badge" src={`/api/clients/${c.id}/logo?v=${encodeURIComponent(c.logo_at)}`} alt={`הלוגו של ${c.name}`}
    width={size} height={size} style={{ width: size, height: size }} loading="lazy" />
}
