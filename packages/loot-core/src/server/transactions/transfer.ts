// @ts-strict-ignore
import { setTrackedDebt } from '#server/budget/debt';
import * as db from '#server/db';
import * as monthUtils from '#shared/months';

import { runRules } from './transaction-rules';

async function getPayee(acct) {
  return db.first<db.DbPayee>('SELECT * FROM payees WHERE transfer_acct = ?', [
    acct,
  ]);
}

async function getTransferredAccount(transaction) {
  if (transaction.payee) {
    const result = await db.first<Pick<db.DbViewPayee, 'transfer_acct'>>(
      'SELECT transfer_acct FROM v_payees WHERE id = ?',
      [transaction.payee],
    );

    return result?.transfer_acct || null;
  }
  return null;
}

async function clearCategory(transaction, transferAcct) {
  const { offbudget: fromOffBudget } = await db.first<
    Pick<db.DbAccount, 'offbudget'>
  >('SELECT offbudget FROM accounts WHERE id = ?', [transaction.account]);
  const { offbudget: toOffBudget } = await db.first<
    Pick<db.DbAccount, 'offbudget'>
  >('SELECT offbudget FROM accounts WHERE id = ?', [transferAcct]);

  // If the transfer is between two on budget or two off budget accounts,
  // we should clear the category, because the category is not relevant
  if (fromOffBudget === toOffBudget) {
    await db.updateTransaction({ id: transaction.id, category: null });
    if (transaction.transfer_id) {
      await db.updateTransaction({
        id: transaction.transfer_id,
        category: null,
      });
    }
    return true;
  }
  return false;
}

function isDebtPaymentFlag(value): boolean {
  return value === true || value === 1;
}

async function getAccountBalance(accountId: string): Promise<number> {
  const result = await db.first<{ balance: number | null }>(
    `SELECT sum(amount) as balance FROM transactions
     WHERE acct = ? AND isParent = 0 AND tombstone = 0`,
    [accountId],
  );
  return result?.balance ?? 0;
}

/**
 * A debt-payment transfer decrements `tracked_debt` on the debt-tracked
 * account that receives the inflow (positive amount).
 *
 * When only the outflow leg is available (e.g. both legs tombstoned and
 * the opposite row is no longer visible), infer the destination from the
 * transfer payee and a negative amount.
 */
async function findDebtPaymentTarget(
  ...legs: Array<{
    account?: string | null;
    amount?: number | null;
    is_debt_payment?: boolean | number | null;
    payee?: string | null;
  } | null>
): Promise<{ accountId: string; paymentAmount: number } | null> {
  for (const leg of legs) {
    if (!leg || !isDebtPaymentFlag(leg.is_debt_payment)) {
      continue;
    }

    if (leg.account && leg.amount > 0) {
      const account = await db.getAccount(leg.account);
      if (account?.debt_tracking) {
        return { accountId: leg.account, paymentAmount: leg.amount };
      }
    }

    if (leg.amount < 0 && leg.payee) {
      const dest = await db.first<Pick<db.DbViewPayee, 'transfer_acct'>>(
        'SELECT transfer_acct FROM v_payees WHERE id = ?',
        [leg.payee],
      );
      if (dest?.transfer_acct) {
        const account = await db.getAccount(dest.transfer_acct);
        if (account?.debt_tracking) {
          return {
            accountId: dest.transfer_acct,
            paymentAmount: -leg.amount,
          };
        }
      }
    }
  }

  return null;
}

async function applyTrackedDebtDelta({
  accountId,
  delta,
  month,
}: {
  accountId: string;
  /** Positive increases tracked debt; negative decreases it (a payment). */
  delta: number;
  month: string;
}): Promise<void> {
  if (delta === 0) {
    return;
  }

  const account = await db.getAccount(accountId);
  if (!account?.debt_tracking) {
    return;
  }

  const balance = await getAccountBalance(accountId);
  await setTrackedDebt({
    accountId,
    amount: (account.tracked_debt ?? 0) + delta,
    balance,
    month,
  });
}

async function settleDebtPaymentChange({
  previous,
  next,
  month,
}: {
  previous: { accountId: string; paymentAmount: number } | null;
  next: { accountId: string; paymentAmount: number } | null;
  month: string;
}): Promise<void> {
  if (
    previous &&
    next &&
    previous.accountId === next.accountId &&
    previous.paymentAmount === next.paymentAmount
  ) {
    return;
  }

  if (previous && next && previous.accountId === next.accountId) {
    // Net adjust on the same debt account (amount or no-op flag edge).
    await applyTrackedDebtDelta({
      accountId: previous.accountId,
      delta: previous.paymentAmount - next.paymentAmount,
      month,
    });
    return;
  }

  if (previous) {
    await applyTrackedDebtDelta({
      accountId: previous.accountId,
      delta: previous.paymentAmount,
      month,
    });
  }

  if (next) {
    await applyTrackedDebtDelta({
      accountId: next.accountId,
      delta: -next.paymentAmount,
      month,
    });
  }
}

/** Prevent double-restore when both transfer legs are deleted in one batch. */
const reversedDebtPaymentPairs = new Set<string>();

function debtPaymentPairKey(
  id: string | null | undefined,
  transferId: string | null | undefined,
): string | null {
  const parts = [id, transferId].filter(Boolean) as string[];
  if (parts.length === 0) {
    return null;
  }
  return parts.sort().join(':');
}

function claimDebtPaymentReversal(
  id: string | null | undefined,
  transferId: string | null | undefined,
): boolean {
  const key = debtPaymentPairKey(id, transferId);
  if (!key || reversedDebtPaymentPairs.has(key)) {
    return false;
  }
  reversedDebtPaymentPairs.add(key);
  // Clear after the current batch of parallel onDelete handlers finishes.
  queueMicrotask(() => reversedDebtPaymentPairs.delete(key));
  return true;
}

export async function addTransfer(transaction, transferredAccount) {
  if (transaction.is_parent) {
    // For split transactions, we should create transfers using child transactions.
    // This is to ensure that the amounts received by the transferred account
    // reflects the amounts in the child transactions and not the parent transaction
    // amount which is the total amount.
    return null;
  }

  const { id: fromPayee } = await db.first<Pick<db.DbPayee, 'id'>>(
    'SELECT id FROM payees WHERE transfer_acct = ?',
    [transaction.account],
  );

  const isDebtPayment = isDebtPaymentFlag(transaction.is_debt_payment);

  const transferTransaction = {
    account: transferredAccount,
    amount: -transaction.amount,
    payee: fromPayee,
    date: transaction.date,
    transfer_id: transaction.id,
    notes: transaction.notes || null,
    schedule: transaction.schedule,
    cleared: false,
    is_debt_payment: isDebtPayment,
  };
  const { notes, cleared, schedule } = await runRules(transferTransaction);
  const matchedSchedule = schedule ?? transaction.schedule;

  const id = await db.insertTransaction({
    ...transferTransaction,
    notes,
    cleared,
    schedule: matchedSchedule,
  });

  await db.updateTransaction({
    id: transaction.id,
    transfer_id: id,
    ...(matchedSchedule ? { schedule: matchedSchedule } : {}),
    ...(isDebtPayment ? { is_debt_payment: true } : {}),
  });
  const categoryCleared = await clearCategory(transaction, transferredAccount);

  const opposite = await db.getTransaction(id);
  const payment = await findDebtPaymentTarget(
    { ...transaction, is_debt_payment: isDebtPayment },
    opposite,
  );
  if (payment) {
    await settleDebtPaymentChange({
      previous: null,
      next: payment,
      month: monthUtils.monthFromDate(transaction.date),
    });
  }

  return {
    id: transaction.id,
    transfer_id: id,
    ...(categoryCleared ? { category: null } : {}),
    ...(isDebtPayment ? { is_debt_payment: true } : {}),
  };
}

export async function removeTransfer(transaction) {
  const transferTrans = await db.getTransaction(transaction.transfer_id);
  const month = monthUtils.monthFromDate(transaction.date);
  const previousPayment = await findDebtPaymentTarget(
    transaction,
    transferTrans,
  );

  // Perform operations on the transfer transaction only
  // if it is found. For example: when users delete both
  // (in & out) transfer transactions at the same time -
  // transfer transaction will not be found.
  if (transferTrans) {
    if (transferTrans.is_child) {
      // If it's a child transaction, we don't delete it because that
      // would invalidate the whole split transaction. Instead of turn
      // it into a normal transaction
      await db.updateTransaction({
        id: transaction.transfer_id,
        transfer_id: null,
        payee: null,
        is_debt_payment: false,
      });
    } else {
      await db.deleteTransaction({ id: transaction.transfer_id });
    }
  }
  await db.updateTransaction({
    id: transaction.id,
    transfer_id: null,
    ...(isDebtPaymentFlag(transaction.is_debt_payment)
      ? { is_debt_payment: false }
      : {}),
  });

  // Restore tracked debt after the opposite leg is gone so clamp uses
  // the post-removal balance. Claim the pair so parallel deletes of both
  // legs only reverse once.
  if (
    previousPayment &&
    claimDebtPaymentReversal(transaction.id, transaction.transfer_id)
  ) {
    await settleDebtPaymentChange({
      previous: previousPayment,
      next: null,
      month,
    });
  }

  return { id: transaction.id, transfer_id: null };
}

export async function updateTransfer(transaction, transferredAccount) {
  const payee = await getPayee(transaction.account);
  const oldOpposite = await db.getTransaction(transaction.transfer_id);
  const month = monthUtils.monthFromDate(transaction.date);

  let previousPayment: { accountId: string; paymentAmount: number } | null =
    null;
  if (oldOpposite) {
    const oldPrimaryAccount = await db.first<
      Pick<db.DbViewPayee, 'transfer_acct'>
    >('SELECT transfer_acct FROM v_payees WHERE id = ?', [oldOpposite.payee]);
    previousPayment = await findDebtPaymentTarget(
      {
        account: oldPrimaryAccount?.transfer_acct,
        amount: -oldOpposite.amount,
        is_debt_payment: oldOpposite.is_debt_payment,
      },
      oldOpposite,
    );
  }

  const isDebtPayment = isDebtPaymentFlag(transaction.is_debt_payment);

  await db.updateTransaction({
    id: transaction.transfer_id,
    account: transferredAccount,
    // Make sure to update the payee on the other side in case the
    // user moved this transaction into another account
    payee: payee.id,
    notes: transaction.notes,
    amount: -transaction.amount,
    schedule: transaction.schedule,
    is_debt_payment: isDebtPayment,
  });

  // Keep the primary leg's flag aligned when present on the update.
  if (transaction.is_debt_payment != null) {
    await db.updateTransaction({
      id: transaction.id,
      is_debt_payment: isDebtPayment,
    });
  }

  const categoryCleared = await clearCategory(transaction, transferredAccount);

  const updatedOpposite = await db.getTransaction(transaction.transfer_id);
  const nextPayment = await findDebtPaymentTarget(
    { ...transaction, is_debt_payment: isDebtPayment },
    updatedOpposite,
  );
  await settleDebtPaymentChange({
    previous: previousPayment,
    next: nextPayment,
    month,
  });

  if (categoryCleared) {
    return {
      id: transaction.id,
      category: null,
      ...(transaction.is_debt_payment != null
        ? { is_debt_payment: isDebtPayment }
        : {}),
    };
  }

  if (transaction.is_debt_payment != null) {
    return { id: transaction.id, is_debt_payment: isDebtPayment };
  }
}

export async function onInsert(transaction) {
  const transferredAccount = await getTransferredAccount(transaction);

  if (transferredAccount) {
    return addTransfer(transaction, transferredAccount);
  }
}

export async function onDelete(transaction) {
  if (transaction.transfer_id) {
    await removeTransfer(transaction);
  }
}

export async function onUpdate(transaction) {
  const transferredAccount = await getTransferredAccount(transaction);

  if (transaction.is_parent) {
    return removeTransfer(transaction);
  }

  if (transferredAccount && !transaction.transfer_id) {
    return addTransfer(transaction, transferredAccount);
  }

  if (!transferredAccount && transaction.transfer_id) {
    return removeTransfer(transaction);
  }

  if (transferredAccount && transaction.transfer_id) {
    return updateTransfer(transaction, transferredAccount);
  }
}
