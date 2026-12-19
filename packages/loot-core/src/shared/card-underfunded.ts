export type CardUnderfundedInput = {
  /** Uncovered amount: max(0, amount owed − Payment Available). */
  uncovered: number;
};

export type CardUnderfundedStatus = {
  isUncovered: boolean;
  uncoveredAmount: number;
};

/**
 * A tracked card is marked when it is Uncovered.
 * Uncovered is the gap between amount owed and Payment Available.
 */
export function computeCardUnderfunded({
  uncovered,
}: CardUnderfundedInput): CardUnderfundedStatus {
  const uncoveredAmount = Math.max(0, uncovered);

  return {
    isUncovered: uncoveredAmount > 0,
    uncoveredAmount,
  };
}

export function isCardUnderfunded(status: CardUnderfundedStatus): boolean {
  return status.isUncovered;
}
