/**
 * Byte size per uploaded attachment path. Entries outlive the composer's list: a send empties the
 * list, and a refused send puts the same images back, which must still count toward the 64 MB cap.
 * An entry goes when the user removes the attachment or the session changes; only a long session's
 * oldest sent entries are pruned, so memory stays bounded.
 */
export class AttachmentSizes {
  private readonly sizes = new Map<string, number>()

  set(path: string, bytes: number): void {
    this.sizes.set(path, bytes)
  }

  has(path: string): boolean {
    return this.sizes.has(path)
  }

  /** Forgets one path; true when it was tracked. */
  forget(path: string): boolean {
    return this.sizes.delete(path)
  }

  clear(): void {
    this.sizes.clear()
  }

  /** Sum of the tracked sizes of `paths`; an unknown path counts as zero. */
  totalOf(paths: Iterable<string>): number {
    let total = 0
    for (const p of paths) total += this.sizes.get(p) ?? 0
    return total
  }

  /** Paths not in `live` that exceed the newest `keep` of them (oldest first, insertion order). */
  prunable(live: ReadonlySet<string>, keep: number): string[] {
    const detached = [...this.sizes.keys()].filter((p) => !live.has(p))
    return detached.slice(0, Math.max(0, detached.length - keep))
  }
}
