/**
 * Count and bytes of attachments that were accepted but have not landed in the composer yet.
 * Paste then drop (or two drops) run `addFiles` concurrently; each one reserves what it accepts
 * here before its first await, so the next add plans against attached plus in-flight and the
 * 20-image and 64 MB caps hold. `pending` is the busy counter.
 */
import { planAttachments, type AttachmentCandidate, type AttachmentPlan } from './attachmentRules'

export class AttachmentLedger {
  private count = 0
  private bytes = 0

  /** Files reserved and not yet released: the composer is busy while this is above zero. */
  get pending(): number {
    return this.count
  }

  get pendingBytes(): number {
    return this.bytes
  }

  /** Plans `files` against what is attached plus what is in flight, and reserves what it accepts. */
  plan<T extends AttachmentCandidate>(
    files: readonly T[],
    attached: { count: number; totalBytes: number }
  ): AttachmentPlan<T> {
    const plan = planAttachments(files, {
      count: attached.count + this.count,
      totalBytes: attached.totalBytes + this.bytes
    })
    for (const file of plan.accepted) {
      this.count += 1
      this.bytes += file.size
    }
    return plan
  }

  /** One reserved file finished (uploaded, failed or skipped): its reservation ends. */
  release(size: number): void {
    this.count = Math.max(0, this.count - 1)
    this.bytes = Math.max(0, this.bytes - size)
  }
}
