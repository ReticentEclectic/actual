type Flag = 0 | 1 | boolean | null | undefined;

type TrackingAccount = {
  debt_tracking?: Flag;
  offbudget?: Flag;
  closed?: Flag;
};

function isOn(value: Flag): boolean {
  return value === 1 || value === true;
}

export function isCreditCardTrackingEnabled(
  account: TrackingAccount | null | undefined,
): boolean {
  if (!account) {
    return false;
  }

  return isOn(account.debt_tracking) && !isOn(account.offbudget);
}

export function canToggleCreditCardTracking(
  account: TrackingAccount | null | undefined,
): boolean {
  if (!account) {
    return false;
  }

  return !isOn(account.offbudget) && !isOn(account.closed);
}
