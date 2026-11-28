export type SaveStatus = 'local' | 'pending' | 'saved';

// The database's unique match ID is authoritative across processes. This gate
// also coalesces in-flight retries in the process that owns the active game.
export class Completion {
  private saved = false;
  private unlocked: readonly string[] = [];
  private pending?: Promise<SaveStatus>;

  get unlockedAchievements() { return this.unlocked; }

  commit(write: () => Promise<readonly string[] | void>): Promise<SaveStatus> {
    if (this.saved) return Promise.resolve('saved');
    this.pending ??= Promise.resolve().then(write).then(awards => {
      this.unlocked = awards ?? [];
      this.saved = true;
      return 'saved' as const;
    }, () => 'pending' as const).finally(() => { this.pending = undefined; });
    return this.pending;
  }
}
