/** Confirmation for permanently deleting a Session from history. */
import { useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionDeleteProps } from '../contract/slots.ts'
import css from '../rows/WorkspaceBrowser.module.css'

/**
 * Confirm removal of the Session captured by the context menu.
 * @param props - deletion request, settlement, and localized controls.
 * @returns the confirmation while a request is open.
 */
export function SessionDeleteDialog({ useDeleteRequest, settleSessionDelete, deleteSession, t }: SessionDeleteProps) {
  const request = useDeleteRequest(current => current)
  const [deleting, setDeleting] = useState(false)
  if (request === null) return null

  const close = () => {
    if (!deleting) settleSessionDelete()
  }
  const confirm = async () => {
    setDeleting(true)
    try {
      await deleteSession(request.sessionId)
    } finally {
      setDeleting(false)
      settleSessionDelete()
    }
  }
  return (
    <Modal
      open
      onClose={close}
      closeLabel={t('close')}
      title={t('menu.deleteSession')}
      description={t('session.delete.confirm', { title: request.displayTitle })}
      footer={(
        <>
          <Button variant="outline" disabled={deleting} onClick={close}>{t('cancel')}</Button>
          <Button variant="outline" className={css.deleteAction} disabled={deleting} onClick={() => { void confirm() }}>
            {t('menu.deleteSession')}
          </Button>
        </>
      )}
    />
  )
}
