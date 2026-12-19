import * as db from '#server/db';
import * as monthUtils from '#shared/months';
import type { AccountEntity, CardAccountMetaEntity } from '#types/models';

import { getTrackedCreditCardIds } from './card-tracking';

function toDbMonth(month: string): number {
  return parseInt(month.replace('-', ''), 10);
}

function requireTrackedCard(accountId: AccountEntity['id']) {
  if (!getTrackedCreditCardIds().includes(accountId)) {
    throw new Error(
      'Payoff settings can only be set on open tracked on-budget credit cards.',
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

export async function setCardPaydownPlan({
  accountId,
  targetMonth,
}: {
  accountId: AccountEntity['id'];
  targetMonth: unknown;
}): Promise<void> {
  requireTrackedCard(accountId);

  let target: number | null = null;
  if (typeof targetMonth === 'string' && targetMonth.trim() !== '') {
    const trimmed = targetMonth.trim();
    if (!monthUtils.isValidYearMonth(trimmed)) {
      throw new Error('Payoff target month must be YYYY-MM.');
    }
    target = toDbMonth(trimmed);
  } else if (typeof targetMonth === 'number' && targetMonth > 0) {
    target = targetMonth;
  }

  await upsertMeta(accountId, {
    plan_monthly_extra: null,
    plan_target_month: target,
    minimum_payment: null,
    minimum_payment_month: null,
  });
}

export async function getCardAccountMetaHandler({
  accountId,
}: {
  accountId: AccountEntity['id'];
}): Promise<CardAccountMetaEntity | null> {
  return getCardAccountMeta(accountId);
}
