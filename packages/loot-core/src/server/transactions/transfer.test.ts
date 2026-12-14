// @ts-strict-ignore
import { expectSnapshotWithDiffer } from '#mocks/util';
import { setTrackedDebt } from '#server/budget/debt';
import * as db from '#server/db';

import * as transfer from './transfer';

beforeEach(global.emptyDatabase());

function getAllTransactions() {
  return db.all<db.DbViewTransaction & { payee_name: db.DbPayee['name'] }>(
    `SELECT t.*, p.name as payee_name
       FROM v_transactions t
       LEFT JOIN payees p ON p.id = t.payee
       ORDER BY date DESC, amount DESC, id
     `,
  );
}

async function prepareDatabase() {
  await db.insertCategoryGroup({ id: 'group1', name: 'group1', is_income: 0 });
  await db.insertCategory({
    id: '1',
    name: 'cat1',
    cat_group: 'group1',
    is_income: 0,
  });
  await db.insertAccount({ id: 'one', name: 'one' });
  await db.insertAccount({ id: 'two', name: 'two' });
  await db.insertAccount({ id: 'three', name: 'three', offbudget: 1 });
  await db.insertPayee({ name: '', transfer_acct: 'one' });
  await db.insertPayee({ name: '', transfer_acct: 'two' });
  await db.insertPayee({
    name: '',
    transfer_acct: 'three',
  });
}

/** Checking + debt-tracked credit card with prior balance/debt. */
async function prepareDebtAccounts({
  cardBalance = -20000,
  trackedDebt = 15000,
}: {
  cardBalance?: number;
  trackedDebt?: number;
} = {}) {
  await prepareDatabase();
  await db.updateAccount({
    id: 'two',
    name: 'two',
    debt_tracking: 1,
    offbudget: 0,
    closed: 0,
  });

  // Seed card balance without going through transfer hooks.
  await db.insertTransaction({
    account: 'two',
    amount: cardBalance,
    date: '2016-12-01',
    notes: 'prior card balance',
  });
  await setTrackedDebt({
    accountId: 'two',
    amount: trackedDebt,
    balance: cardBalance,
    month: '2016-12',
  });

  return {
    transferCard: await db.first<db.DbPayee>(
      "SELECT * FROM payees WHERE transfer_acct = 'two'",
    ),
  };
}

type Transaction = {
  account: string;
  amount: number;
  category?: string;
  date: string;
  id?: string;
  notes?: string;
  payee: string;
  transfer_id?: string;
  is_parent?: boolean;
  is_child?: boolean;
  parent_id?: string;
  is_debt_payment?: boolean;
};

describe('Transfer', () => {
  test('transfers are properly inserted/updated/deleted', async () => {
    await prepareDatabase();

    let transaction: Transaction = {
      account: 'one',
      amount: 5000,
      payee: await db.insertPayee({ name: 'Non-transfer' }),
      date: '2017-01-01',
    };
    await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    const differ = expectSnapshotWithDiffer(await getAllTransactions());

    const transferTwo = await db.first<db.DbPayee>(
      "SELECT * FROM payees WHERE transfer_acct = 'two'",
    );
    const transferThree = await db.first<db.DbPayee>(
      "SELECT * FROM payees WHERE transfer_acct = 'three'",
    );

    transaction = {
      account: 'one',
      amount: 5000,
      payee: transferTwo.id,
      date: '2017-01-01',
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);
    differ.expectToMatchDiff(await getAllTransactions());

    // Fill the transaction out
    transaction = await db.getTransaction(transaction.id);
    expect(transaction.transfer_id).toBeDefined();

    transaction = {
      ...transaction,
      date: '2017-01-05',
      notes: 'This is a note',
    };
    await db.updateTransaction(transaction);
    await transfer.onUpdate(transaction);
    differ.expectToMatchDiff(await getAllTransactions());

    transaction = {
      ...transaction,
      payee: transferThree.id,
    };
    await db.updateTransaction(transaction);
    await transfer.onUpdate(transaction);
    differ.expectToMatchDiff(await getAllTransactions());

    transaction = {
      ...transaction,
      payee: await db.insertPayee({ name: 'Not transferred anymore' }),
    };
    await db.updateTransaction(transaction);
    await transfer.onUpdate(transaction);
    differ.expectToMatchDiff(await getAllTransactions());

    // Make sure it's not a linked transaction anymore
    transaction = await db.getTransaction(transaction.id);
    expect(transaction.transfer_id).toBeNull();

    // Re-transfer it
    transaction = {
      ...transaction,
      payee: transferTwo.id,
    };
    await db.updateTransaction(transaction);
    await transfer.onUpdate(transaction);
    differ.expectToMatchDiff(await getAllTransactions());

    transaction = await db.getTransaction(transaction.id);
    expect(transaction.transfer_id).toBeDefined();

    await db.deleteTransaction(transaction);
    await transfer.onDelete(transaction);
    differ.expectToMatchDiff(await getAllTransactions());
  });

  test('transfers are properly de-categorized', async () => {
    await prepareDatabase();

    const transferTwo = await db.first<db.DbPayee>(
      "SELECT * FROM payees WHERE transfer_acct = 'two'",
    );
    const transferThree = await db.first<db.DbPayee>(
      "SELECT * FROM payees WHERE transfer_acct = 'three'",
    );

    let transaction: Transaction = {
      account: 'one',
      amount: 5000,
      payee: await db.insertPayee({ name: 'Non-transfer' }),
      date: '2017-01-01',
      category: '1',
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    const differ = expectSnapshotWithDiffer(await getAllTransactions());

    transaction = {
      ...(await db.getTransaction(transaction.id)),
      payee: transferThree.id,
      notes: 'hi',
    };
    await db.updateTransaction(transaction);
    await transfer.onUpdate(transaction);
    differ.expectToMatchDiff(await getAllTransactions());

    transaction = {
      ...(await db.getTransaction(transaction.id)),
      payee: transferTwo.id,
    };
    await db.updateTransaction(transaction);
    await transfer.onUpdate(transaction);
    differ.expectToMatchDiff(await getAllTransactions());
  });

  test('split transfers are retained on child transactions', async () => {
    // test: first add a txn having a transfer acct payee
    // then mark it as `is_parent` and add a child txn
    // the child txn should have a different transfer acct payee
    // and `is_child` set to true
    await prepareDatabase();

    const [transferOne, transferTwo] = await Promise.all([
      db.first<db.DbPayee>("SELECT * FROM payees WHERE transfer_acct = 'one'"),
      db.first<db.DbPayee>("SELECT * FROM payees WHERE transfer_acct = 'two'"),
    ]);

    let parent: Transaction = {
      account: 'one',
      amount: 5000,
      payee: transferTwo.id,
      date: '2017-01-01',
    };
    parent.id = await db.insertTransaction(parent);
    await transfer.onInsert(parent);
    parent = await db.getTransaction(parent.id);

    const differ = expectSnapshotWithDiffer(await getAllTransactions());

    // mark the txn as parent
    await db.updateTransaction({ id: parent.id, is_parent: true });
    await transfer.onUpdate(parent);
    differ.expectToMatchDiff(await getAllTransactions());

    // add a child txn
    let child: Transaction = {
      account: 'one',
      amount: 2000,
      payee: transferOne.id,
      date: '2017-01-01',
      is_child: true,
      parent_id: parent.id,
    };
    child.id = await db.insertTransaction(child);
    await transfer.onInsert(child);
    differ.expectToMatchDiff(await getAllTransactions());

    // ensure that the child txn has the correct transfer acct payee
    child = await db.getTransaction(child.id);
    expect(child.transfer_id).not.toBe(parent.transfer_id);
    expect(child.payee).toBe(transferOne.id);
  });
});

describe('Debt-payment transfers', () => {
  test('flagged payment decrements destination tracked_debt and stays categoryless', async () => {
    const { transferCard } = await prepareDebtAccounts();

    let transaction: Transaction = {
      account: 'one',
      amount: -5000,
      payee: transferCard.id,
      date: '2017-01-15',
      category: '1',
      is_debt_payment: true,
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    transaction = await db.getTransaction(transaction.id);
    const opposite = await db.getTransaction(transaction.transfer_id);

    expect(transaction.category).toBeNull();
    expect(opposite.category).toBeNull();
    expect(transaction.is_debt_payment).toBe(true);
    expect(opposite.is_debt_payment).toBe(true);
    expect(opposite.account).toBe('two');
    expect(opposite.amount).toBe(5000);

    const card = await db.getAccount('two');
    expect(card?.tracked_debt).toBe(10000);

    const history = await db.first<{ amount: number }>(
      `SELECT amount FROM debt_history WHERE id = ?`,
      ['201701-two'],
    );
    expect(history?.amount).toBe(10000);
  });

  test('ordinary transfers do not change tracked_debt', async () => {
    const { transferCard } = await prepareDebtAccounts();

    const transaction: Transaction = {
      account: 'one',
      amount: -5000,
      payee: transferCard.id,
      date: '2017-01-15',
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    const card = await db.getAccount('two');
    expect(card?.tracked_debt).toBe(15000);

    const primary = await db.getTransaction(transaction.id);
    const opposite = await db.getTransaction(primary.transfer_id);
    expect(primary.is_debt_payment).toBeFalsy();
    expect(opposite.is_debt_payment).toBeFalsy();
  });

  test('deleting a debt payment restores tracked_debt', async () => {
    const { transferCard } = await prepareDebtAccounts();

    let transaction: Transaction = {
      account: 'one',
      amount: -4000,
      payee: transferCard.id,
      date: '2017-01-15',
      is_debt_payment: true,
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    expect((await db.getAccount('two'))?.tracked_debt).toBe(11000);

    transaction = await db.getTransaction(transaction.id);
    await db.deleteTransaction(transaction);
    await transfer.onDelete(transaction);

    expect((await db.getAccount('two'))?.tracked_debt).toBe(15000);
  });

  test('unflagging a debt payment restores tracked_debt', async () => {
    const { transferCard } = await prepareDebtAccounts();

    let transaction: Transaction = {
      account: 'one',
      amount: -4000,
      payee: transferCard.id,
      date: '2017-01-15',
      is_debt_payment: true,
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    transaction = await db.getTransaction(transaction.id);
    transaction = { ...transaction, is_debt_payment: false };
    await db.updateTransaction(transaction);
    await transfer.onUpdate(transaction);

    expect((await db.getAccount('two'))?.tracked_debt).toBe(15000);

    const primary = await db.getTransaction(transaction.id);
    const opposite = await db.getTransaction(primary.transfer_id);
    expect(primary.is_debt_payment).toBe(false);
    expect(opposite.is_debt_payment).toBe(false);
  });

  test('changing a debt payment amount adjusts tracked_debt by the delta', async () => {
    const { transferCard } = await prepareDebtAccounts();

    let transaction: Transaction = {
      account: 'one',
      amount: -5000,
      payee: transferCard.id,
      date: '2017-01-15',
      is_debt_payment: true,
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);
    expect((await db.getAccount('two'))?.tracked_debt).toBe(10000);

    transaction = await db.getTransaction(transaction.id);
    transaction = { ...transaction, amount: -3000 };
    await db.updateTransaction(transaction);
    await transfer.onUpdate(transaction);

    expect((await db.getAccount('two'))?.tracked_debt).toBe(12000);
    const opposite = await db.getTransaction(transaction.transfer_id);
    expect(opposite.amount).toBe(3000);
  });

  test('overpayment clamps tracked_debt to zero', async () => {
    const { transferCard } = await prepareDebtAccounts({
      cardBalance: -5000,
      trackedDebt: 5000,
    });

    const transaction: Transaction = {
      account: 'one',
      amount: -8000,
      payee: transferCard.id,
      date: '2017-01-15',
      is_debt_payment: true,
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    const card = await db.getAccount('two');
    // Balance after payment: -5000 + 8000 = 3000 → max tracked debt is 0
    expect(card?.tracked_debt).toBe(0);
  });

  test('payment entered on the debt account side also decrements tracked_debt', async () => {
    const { transferCard: _unused } = await prepareDebtAccounts();
    const transferChecking = await db.first<db.DbPayee>(
      "SELECT * FROM payees WHERE transfer_acct = 'one'",
    );

    const transaction: Transaction = {
      account: 'two',
      amount: 2500,
      payee: transferChecking.id,
      date: '2017-01-20',
      is_debt_payment: true,
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    expect((await db.getAccount('two'))?.tracked_debt).toBe(12500);
  });

  test('restores tracked_debt when both transfer legs are already gone', async () => {
    const { transferCard } = await prepareDebtAccounts();

    let transaction: Transaction = {
      account: 'one',
      amount: -4000,
      payee: transferCard.id,
      date: '2017-01-15',
      is_debt_payment: true,
    };
    transaction.id = await db.insertTransaction(transaction);
    await transfer.onInsert(transaction);

    transaction = await db.getTransaction(transaction.id);
    const oppositeId = transaction.transfer_id;
    expect((await db.getAccount('two'))?.tracked_debt).toBe(11000);

    // Simulate deleting both legs before transfer hooks run.
    await db.deleteTransaction({ id: transaction.id });
    await db.deleteTransaction({ id: oppositeId });
    await transfer.onDelete(transaction);

    expect((await db.getAccount('two'))?.tracked_debt).toBe(15000);
  });
});
