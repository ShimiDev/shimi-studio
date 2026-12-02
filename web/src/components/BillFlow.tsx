// הדרך מסשן שנגמר לחיוב ולמסמך:
// 1. כרטיס "הסשן נשמר" שקופץ כשעוצרים שעון של לקוח, עם "לחייב עכשיו".
// 2. חלון חיוב אחד לכל המערכת: לפרויקט = "תמחור וסגירה" (עיגול, תעריף, חיוב ודרישת תשלום),
//    לשעות בלי פרויקט = חיוב מהשעות, ואחריו הצעה להפיק דרישת תשלום.
import { useStore, useData } from '../store'
import { spoken } from '../format'
import { BillDialog } from './ProjectBilling'
import { ChargeForm } from './Forms'
import { workKind, type Project, type Track } from '../../../shared/types'

export function SessionDoneCard() {
  const S = useStore()
  const d = S.doneSession
  // בזמן REC עם לקוח באולפן לא מראים כלום על לקוח אחר
  if (!d || S.privacy) return null
  const k = workKind(d.kind)
  return (
    <aside className="done-card" role="status" aria-live="polite" style={{ ['--dk' as string]: k.color }}>
      <button className="achip-x done-x" type="button" aria-label="סגירה" onClick={S.dismissDone}>×</button>
      <div className="done-t"><span className="kind-dot" style={{ background: k.color }} />
        נשמרו <b className="num">{spoken(d.seconds)}</b> {k.label}{d.clientName ? <> ל<b>{d.clientName}</b></> : null}</div>
      <div className="done-sub mute">{d.projectTitle ? <>בפרויקט {d.projectTitle}</> : d.projectId ? 'בפרויקט' : 'בלי פרויקט'} · עוד לא חויב</div>
      <div className="done-acts">
        <button className="btn small primary" type="button" onClick={() => S.openBilling(d.clientId, d.projectId)}>לחייב עכשיו</button>
        <button className="btn small ghost" type="button" onClick={S.dismissDone}>אחר כך</button>
      </div>
    </aside>
  )
}

export function BillingHost() {
  const S = useStore()
  if (!S.billing) return null
  const { clientId, projectId } = S.billing
  return projectId
    ? <ProjectBill key={projectId} projectId={projectId} clientId={clientId} onClose={S.closeBilling} />
    : <ChargeForm clientId={clientId} noProject onClose={S.closeBilling} />
}

function ProjectBill({ projectId, clientId, onClose }: { projectId: string; clientId: string; onClose(): void }) {
  const { data } = useData<{ project: Project; tracks: Track[] }>(`/projects/${projectId}`)
  if (!data) return null
  return <BillDialog projectId={projectId} projectTitle={data.project.title} clientId={clientId}
    itemsDone={data.tracks.filter(t => t.status === 'done').length} onClose={onClose} />
}
