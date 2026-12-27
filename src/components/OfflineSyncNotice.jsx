import { useEffect, useState } from 'react'
import { getOfflineDeviceStatus } from '../lib/offlineQueue'
import styles from './OfflineSyncNotice.module.css'
function readStatus(uid) { return {...getOfflineDeviceStatus(uid),online:navigator.onLine!==false} }
export default function OfflineSyncNotice({uid,onOpenSettings}) {
  const [status,setStatus] = useState(() => readStatus(uid))
  useEffect(() => {
    const refresh = () => setStatus(readStatus(uid))
    refresh()
    const events=['online','offline','storage','buhay:offline-queue-changed']
    events.forEach(event=>window.addEventListener(event,refresh))
    return ()=>events.forEach(event=>window.removeEventListener(event,refresh))
  },[uid])
  const {count,held,unknown,trusted,online,busy}=status
  if (online && !count && !held && !unknown) return null
  let title,detail
  if (held) { title='Pending sync is paused'; detail='An account cleanup did not finish. Review offline device privacy before resuming.' }
  else if (unknown) { title='Offline records need review'; detail='Some older local data could not be safely identified. Review it before backups or account cleanup.' }
  else if (count) { title=`${count} pending ${count===1?'transaction':'transactions'}`; detail=busy&&online?'Synchronizing…':online?'These records are still on this device and have not been confirmed in the cloud.':'Stored on this device; synchronization resumes when connected.' }
  else { title='You are offline'; detail=trusted?'New transactions may be saved on this trusted device. Other app data may require a connection.':'New transactions require a connection or your permission to save locally on a trusted device.' }
  return <section className={styles.notice} aria-label="Offline and sync status" role="status"><div><strong>{title}</strong><p>{detail}</p></div><button type="button" onClick={onOpenSettings}>Review settings</button></section>
}
