type Flag = 0 | 1 | boolean | null | undefined;

type TrackingAccount = {
  type?: string | null;
  debt_tracking?: Flag;
  offbudget?: Flag;
  closed?: Flag;
};

function isOn(value: Flag): boolean {
  return value === 1 || value === true;
}

export function isCreditCardAccount(
  account: TrackingAccount | null | undefined,
): boolean {
  return account?.type === 'credit';
}

export function isCreditCardTrackingEnabled(
  account: TrackingAccount | null | undefined,
): boolean {
  if (!account) {
    return false;
  }

  return (
    isOn(account.debt_tracking) &&
    isCreditCardAccount(account) &&
    !isOn(account.offbudget)
  );
}

export function canToggleCreditCardTracking(
  account: TrackingAccount | null | undefined,
): boolean {
  if (!account) {
    return false;
  }

  return (
    isCreditCardAccount(account) &&
    !isOn(account.offbudget) &&
    !isOn(account.closed)
  );
}
