/**
 * Picked, pasted and dropped images: limits, HEIC/HEIF/TIFF to JPEG, upload, inline notices.
 * The session hook still owns the attached list; this adds files to it through `setAttachedImages`.
 *
 * Sizes and previews are kept per uploaded path until the user removes the attachment or the
 * session changes, not until the list empties: a send clears the list, and a refused send puts the
 * same images back, which must still count toward the caps and still show their thumbnails.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { agentApi } from '@/rpc'
import { nativeBridge } from '@/native/bridge'
import {
  classifyAttachment,
  pastedImageName,
  type AttachmentCandidate
} from './attachmentRules'
import { AttachmentLedger } from './attachmentLedger'
import { AttachmentSizes } from './attachmentSizes'
import { convertToJpeg } from './imageConvert'
import { makeThumbnailUrl } from './thumbnail'

type AttachedImage = { path: string; name: string }

/** Sent attachments whose size and thumbnail are kept in case a refused send restores them. */
export const KEPT_DETACHED_MAX = 40

export interface ComposerAttachments {
  /** Files being converted or uploaded right now. */
  busy: boolean
  /** Inline error/notice sentences for the last add; empty when all went well. */
  notices: string[]
  dismissNotices: () => void
  addFiles: (files: FileList | File[] | null, source?: 'picker' | 'paste' | 'drop') => Promise<void>
  /** Drops an attachment from the composer and forgets its size and preview. */
  remove: (path: string) => void
  /** Count and bytes of what is attached now, for the indicator. */
  totalBytes: number
  /** Object URL of an attachment's small thumbnail, when this composer uploaded it. */
  previewUrl: (path: string) => string | undefined
}

export function useComposerAttachments(args: {
  sessionId: string | null
  /** Id reserved for the session the first send will create, so images can upload before it. */
  draftSessionId: () => string
  attachedImages: AttachedImage[]
  setAttachedImages: React.Dispatch<React.SetStateAction<AttachedImage[]>>
  /** Cleared after each add so the same file can be picked again. */
  fileInput?: React.RefObject<HTMLInputElement | null>
}): ComposerAttachments {
  const { sessionId, draftSessionId, attachedImages, setAttachedImages, fileInput } = args
  const [busy, setBusy] = useState(false)
  const [notices, setNotices] = useState<string[]>([])
  const [, setPreviewVersion] = useState(0)
  const sizes = useRef(new AttachmentSizes())
  const previews = useRef(new Map<string, string>())
  const ledgerRef = useRef(new AttachmentLedger())
  const sessionRef = useRef(sessionId)
  sessionRef.current = sessionId
  const attachedRef = useRef(attachedImages)
  attachedRef.current = attachedImages

  const forget = useCallback((path: string) => {
    sizes.current.forget(path)
    const url = previews.current.get(path)
    if (url) URL.revokeObjectURL(url)
    previews.current.delete(path)
  }, [])

  const forgetAll = useCallback(() => {
    for (const url of previews.current.values()) URL.revokeObjectURL(url)
    previews.current.clear()
    sizes.current.clear()
  }, [])

  // A new session starts clean: its own caps, no stale thumbnails, no stale in-flight reservations.
  useEffect(() => {
    setNotices([])
    ledgerRef.current = new AttachmentLedger()
    setBusy(false)
    return forgetAll
  }, [sessionId, forgetAll])

  const dismissNotices = useCallback(() => setNotices([]), [])

  const remove = useCallback(
    (path: string) => {
      forget(path)
      attachedRef.current = attachedRef.current.filter((x) => x.path !== path)
      setAttachedImages((prev) => prev.filter((x) => x.path !== path))
    },
    [forget, setAttachedImages]
  )

  /** Bounds memory on a long session: only the newest sent attachments stay restorable. */
  const pruneDetached = useCallback(() => {
    const live = new Set(attachedRef.current.map((i) => i.path))
    for (const path of sizes.current.prunable(live, KEPT_DETACHED_MAX)) forget(path)
  }, [forget])

  const addFiles = useCallback(
    async (list: FileList | File[] | null, source: 'picker' | 'paste' | 'drop' = 'picker') => {
      const picked = list ? Array.from(list) : []
      const ledger = ledgerRef.current
      const sid = sessionRef.current
      // Updates this add's own busy flag from the ledger that was current when it began.
      const syncBusy = () => {
        if (ledgerRef.current === ledger) setBusy(ledger.pending > 0)
      }
      let reserved: (File & AttachmentCandidate)[] = []
      try {
        if (picked.length === 0) return
        // A chat with no session yet uploads under the id its first send will create the session with.
        const uploadSid = sid ?? draftSessionId()
        const now = Date.now()
        const named =
          source === 'paste'
            ? picked.map((f, i) => {
                const name = pastedImageName(f, i, now)
                return name === f.name ? f : new File([f], name, { type: f.type })
              })
            : picked
        const total = sizes.current.totalOf(attachedRef.current.map((p) => p.path))
        // Reserved synchronously (no await before this line since the call), so a second add that
        // starts before this one finishes plans against what this one holds.
        const plan = ledger.plan<File & AttachmentCandidate>(named, {
          count: attachedRef.current.length,
          totalBytes: total
        })
        reserved = [...plan.accepted]
        const errors = [...plan.errors]
        setNotices(errors)
        if (plan.accepted.length === 0) return
        setBusy(true)
        pruneDetached()
        for (const file of plan.accepted) {
          try {
            let upload: File = file
            if (classifyAttachment(file) === 'convert') {
              try {
                upload = await convertToJpeg(file)
              } catch {
                errors.push(`Couldn't convert ${file.name} to JPEG. It may be damaged or unsupported.`)
                setNotices([...errors])
                continue
              }
            }
            try {
              const uploaded = await agentApi.uploadAttachment(uploadSid, {
                name: upload.name,
                bytes: new Uint8Array(await upload.arrayBuffer())
              })
              // An attachment uploaded for a previous session must not join this one's composer.
              // A draft id (no session yet) stays valid until another session takes the tab.
              if (sessionRef.current !== sid) return
              sizes.current.set(uploaded.path, upload.size)
              attachedRef.current = [...attachedRef.current, uploaded]
              setAttachedImages((prev) => [...prev, uploaded])
              void makeThumbnailUrl(upload).then((url) => {
                if (!url) return
                // Gone already (removed, or another session): nothing to show it on.
                if (sessionRef.current !== sid || !sizes.current.has(uploaded.path)) {
                  URL.revokeObjectURL(url)
                  return
                }
                previews.current.set(uploaded.path, url)
                setPreviewVersion((v) => v + 1)
              })
            } catch (err) {
              if (sessionRef.current !== sid) return
              errors.push(`${upload.name}: ${err instanceof Error ? err.message : 'upload failed'}`)
              setNotices([...errors])
            }
          } finally {
            ledger.release(file.size)
            reserved = reserved.filter((f) => f !== file)
            syncBusy()
          }
        }
        if (errors.length === 0) nativeBridge.haptic('success')
      } finally {
        // Anything still reserved (an early return) ends here.
        for (const file of reserved) ledger.release(file.size)
        syncBusy()
        if (fileInput?.current) fileInput.current.value = ''
      }
    },
    [setAttachedImages, fileInput, pruneDetached, draftSessionId]
  )

  const totalBytes = sizes.current.totalOf(attachedImages.map((p) => p.path))
  const previewUrl = useCallback((path: string) => previews.current.get(path), [])
  return { busy, notices, dismissNotices, addFiles, remove, totalBytes, previewUrl }
}
