/**
 * The plan each account's allowance readings name (docs/model-lists.md,
 * "Where served comes from"). A plan that changes between two readings - a Claude
 * upgrade from Pro to Max, a ChatGPT plan from Plus to Pro - can change the
 * models the account is offered, so the account's model list is read once
 * then rather than at the next pass. The first plan an account's reading
 * names only sets what later readings are compared with: the account's
 * first read already runs when it is first seen.
 */
export class PlanWatch {
  private readonly last = new Map<string, string>();

  /** Whether this reading names a plan other than the account's previous reading did. */
  changed(accountId: string, plan: string | undefined): boolean {
    if (!plan) return false;
    const previous = this.last.get(accountId);
    this.last.set(accountId, plan);
    return previous !== undefined && previous !== plan;
  }
}
