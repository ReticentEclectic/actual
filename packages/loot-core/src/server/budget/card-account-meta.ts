import * as db from '#server/db';
import { safeNumber } from '#shared/util';
import type { AccountEntity, CardAccountMetaEntity } from '#types/models';

import { getTrackedCreditCardIds } from './card-tracking';

function toDbMonth(month: string): number {
  return parseInt(month.replace('-', ''), 10);
}

function requireTrackedCard(accountId: AccountEntity['id']) {
  if (!getTrackedCreditCardIds().includes(accountId)) {
    throw new Error(
      'Paydown settings can only be set on open tracked on-budget credit cards.',
    );
  }
}

export function getCardAccountMeta(
  accountId: AccountEntity['id'],
): CardAccountMetaEntity | null {
  const row = db.firstSync<CardAccountMetaEntity>(
    `SELECT id, minimum_payment, minimum_payment_month,
            plan_monthly_extra, plan_target_month, tombstone
       FROM card_account_meta
      WHERE id = ? AND IFNULL(tombstone, 0) = 0`,
    [accountId],
  );
  return row ?? null;
}

async function upsertMeta(
  accountId: AccountEntity['id'],
  patch: Partial<
    Pick<
      CardAccountMetaEntity,
      | 'minimum_payment'
      | 'minimum_payment_month'
      | 'plan_monthly_extra'
      | 'plan_target_month'
    >
  >,
) {
  const existing = db.firstSync<Pick<CardAccountMetaEntity, 'id'>>(
    `SELECT id FROM card_account_meta WHERE id = ?`,
    [accountId],
  );
  if (existing) {
    await db.update('card_account_meta', {
      id: accountId,
      tombstone: 0,
      ...patch,
    });
    return;
  }
  await db.insert('card_account_meta', {
    id: accountId,
    tombstone: 0,
    minimum_payment: null,
    minimum_payment_month: null,
    plan_monthly_extra: null,
    plan_target_month: null,
    ...patch,
  });
}

export async function setCardMinimumPayment({
  accountId,
  minimumPayment,
  month,
}: {
  accountId: AccountEntity['id'];
  minimumPayment: unknown;
  month?: string;
}): Promise<void> {
  requireTrackedCard(accountId);

  if (minimumPayment == null) {
    await upsertMeta(accountId, {
      minimum_payment: null,
      minimum_payment_month: null,
    });
    return;
  }

  const amount = safeNumber(
    typeof minimumPayment === 'number' ? minimumPayment : 0,
  );
  if (amount < 0) {
    throw new Error('Minimum payment cannot be negative.');
  }

  await upsertMeta(accountId, {
    minimum_payment: amount,
    minimum_payment_month: month ? toDbMonth(month) : null,
  });
}

export async function setCardPaydownPlan({
  accountId,
  monthlyExtra,
  targetMonth,
}: {
  accountId: AccountEntity['id'];
  monthlyExtra: unknown;
  targetMonth: unknown;
}): Promise<void> {
  requireTrackedCard(accountId);

  let extra: number | null = null;
  if (monthlyExtra != null && monthlyExtra !== '') {
    extra = safeNumber(typeof monthlyExtra === 'number' ? monthlyExtra : 0);
    if (extra < 0) {
      throw new Error('Paydown extra cannot be negative.');
    }
    if (extra === 0) {
      extra = null;
    }
  }

  let target: number | null = null;
  if (typeof targetMonth === 'string' && targetMonth.trim() !== '') {
    const trimmed = targetMonth.trim();
    if (!/^\d{4}-\d{2}$/.test(trimmed)) {
      throw new Error('Paydown target month must be YYYY-MM.');
    }
    target = toDbMonth(trimmed);
  } else if (typeof targetMonth === 'number' && targetMonth > 0) {
    target = targetMonth;
  }

  await upsertMeta(accountId, {
    plan_monthly_extra: extra,
    plan_target_month: target,
  });
}

export async function getCardAccountMetaHandler({
  accountId,
}: {
  accountId: AccountEntity['id'];
}): Promise<CardAccountMetaEntity | null> {
  return getCardAccountMeta(accountId);
}
