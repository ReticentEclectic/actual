export type CardUnderfundedInput = {
  /** Uncovered amount: max(0, amount owed − Payment Available). */
  uncovered: number;
  paymentAvailable: number;
  /** Null when the card has no minimum payment set. */
  minimumPayment: number | null | undefined;
};

export type CardUnderfundedStatus = {
  isUncovered: boolean;
  isShort: boolean;
  uncoveredAmount: number;
  shortfallAmount: number;
};

/**
 * A tracked card is underfunded when it is Uncovered, Short, or both.
 * Uncovered is the gap between amount owed and Payment Available.
 * Short is Payment Available below the card's minimum payment.
 */
export function computeCardUnderfunded({
  uncovered,
  paymentAvailable,
  minimumPayment,
}: CardUnderfundedInput): CardUnderfundedStatus {
  const uncoveredAmount = Math.max(0, uncovered);
  const minimum = minimumPayment ?? null;
  const isShort = minimum != null && minimum > 0 && paymentAvailable < minimum;

  return {
    isUncovered: uncoveredAmount > 0,
    isShort,
    uncoveredAmount,
    shortfallAmount: isShort ? minimum - paymentAvailable : 0,
  };
}

export function isCardUnderfunded(status: CardUnderfundedStatus): boolean {
  return status.isUncovered || status.isShort;
}
