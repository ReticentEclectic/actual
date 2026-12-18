export const ACCOUNT_TYPES = [
  'checking',
  'savings',
  'credit',
  'investment',
  'mortgage',
  'debt',
  'other',
] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const DEFAULT_ACCOUNT_TYPE: AccountType = 'checking';

export function isAccountType(value: unknown): value is AccountType {
  return (
    typeof value === 'string' &&
    (ACCOUNT_TYPES as readonly string[]).includes(value)
  );
}

export function normalizeAccountType(
  type: string | null | undefined,
): AccountType | null {
  if (type == null || type === '') {
    return null;
  }
  if (!isAccountType(type)) {
    throw new Error(`Invalid account type: ${type}`);
  }
  return type;
}
