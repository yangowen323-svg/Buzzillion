export type SaveStatus = 'local' | 'pending' | 'saved';

// The database's unique match ID is authoritative across processes. This gate
// also coalesces in-flight retries in the process that owns the active game.
export class Completion {
  private saved = false;
  private pending?: Promise<SaveStatus>;

  commit(write: () => Promise<void>): Promise<SaveStatus> {
    if (this.saved) return Promise.resolve('saved');
    this.pending ??= Promise.resolve().then(write).then(() => {
      this.saved = true;
      return 'saved' as const;
    }, () => 'pending' as const).finally(() => { this.pending = undefined; });
    return this.pending;
  }
}
