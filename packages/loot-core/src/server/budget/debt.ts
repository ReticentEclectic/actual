/**
 * Clamp helpers for the first-class `tracked_debt` primitive.
 *
 * Invariant: tracked debt is never negative and never exceeds the
 * account's owed balance (`max(0, -balance)`). Writers must apply this
 * clamp on every update so synced clients stay consistent.
 */

/**
 * Maximum tracked debt allowed for an account balance (integer cents).
 * Positive / zero balances allow no tracked debt.
 */
export function maxTrackedDebtForBalance(balance: number): number {
  return Math.max(0, -balance);
}

/**
 * Clamp a proposed tracked-debt value to `[0, max(0, -balance)]`.
 */
export function clampTrackedDebt(proposed: number, balance: number): number {
  const max = maxTrackedDebtForBalance(balance);
  return Math.max(0, Math.min(proposed, max));
}
