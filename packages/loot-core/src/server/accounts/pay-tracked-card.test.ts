import { app as accountsApp } from '#server/accounts/app';
import { setBudget } from '#server/budget/actions';
import { createAllBudgets } from '#server/budget/base';
import * as db from '#server/db';
import { loadMappings } from '#server/db/mappings';
import * as sheet from '#server/sheet';
import * as monthUtils from '#shared/months';

beforeEach(async () => {
  await global.emptyDatabase()();
  await loadMappings();
});

const month = '2017-01';

async function setupTrackedCard() {
  await db.insertCategoryGroup({
    id: 'income',
    name: 'Income',
    is_income: 1,
  });
  await db.insertCategoryGroup({ id: 'expenses', name: 'Expenses' });
  await db.insertCategory({
    id: 'salary',
    name: 'Salary',
    cat_group: 'income',
    is_income: 1,
  });
  await db.insertCategory({
    id: 'clothes',
    name: 'Clothes',
    cat_group: 'expenses',
  });
  await db.insertAccount({
    id: 'checking',
    name: 'Checking',
    type: 'checking',
  });
  await db.insertAccount({
    id: 'card',
    name: 'Visa',
    type: 'credit',
    debt_tracking: 1,
  });
  await db.insertAccount({
    id: 'savings',
    name: 'Savings',
    type: 'savings',
  });
  await db.insertPayee({
    id: 'transfer-checking',
    name: '',
    transfer_acct: 'checking',
  });
  await db.insertPayee({
    id: 'transfer-card',
    name: '',
    transfer_acct: 'card',
  });
  await db.insertPayee({
    id: 'transfer-savings',
    name: '',
    transfer_acct: 'savings',
  });

  db.runQuery("INSERT INTO preferences (id, value) VALUES ('budgetType', ?)", [
    'envelope',
  ]);
  await sheet.loadSpreadsheet(db);
  sheet.get().meta().budgetType = 'envelope';
  await createAllBudgets();

  await db.insertTransaction({
    date: '2017-01-01',
    account: 'checking',
    amount: 200000,
    category: 'salary',
  });
  await setBudget({ category: 'clothes', month, amount: 10000 });
  await db.insertTransaction({
    date: '2017-01-10',
    account: 'card',
    amount: -4000,
    category: 'clothes',
  });
  await sheet.waitOnSpreadsheet();
}

describe('account-pay-tracked-card', () => {
  it('creates a transfer that spends reserved Funded money', async () => {
    await setupTrackedCard();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);

    const result = await accountsApp.handlers['account-pay-tracked-card']({
      accountId: 'card',
      fromAccountId: 'checking',
      amount: 4000,
      date: '2017-01-15',
    });
    await sheet.waitOnSpreadsheet();

    expect(result.amount).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(6000);

    const payment = await db.getTransaction(result.id);
    expect(payment?.account).toBe('checking');
    expect(payment?.amount).toBe(-4000);
    expect(payment?.transfer_id).toBeTruthy();

    const other = await db.getTransaction(payment?.transfer_id ?? '');
    expect(other?.account).toBe('card');
    expect(other?.amount).toBe(4000);
  });

  it('defaults the amount to remaining reserved', async () => {
    await setupTrackedCard();

    await accountsApp.handlers['account-pay-tracked-card']({
      accountId: 'card',
      fromAccountId: 'checking',
      date: '2017-01-15',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(4000);
  });

  it('allows a partial payment from another on-budget account', async () => {
    await setupTrackedCard();

    await accountsApp.handlers['account-pay-tracked-card']({
      accountId: 'card',
      fromAccountId: 'savings',
      amount: 1500,
      date: '2017-01-18',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(2500);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(1500);
  });

  it('rejects paying more than reserved plus unfunded debt', async () => {
    await setupTrackedCard();

    await expect(
      accountsApp.handlers['account-pay-tracked-card']({
        accountId: 'card',
        fromAccountId: 'checking',
        amount: 5000,
        date: '2017-01-15',
      }),
    ).rejects.toThrow('reserved plus unfunded');
  });

  it('pays unfunded debt after reserved is gone and reduces Unfunded', async () => {
    await setupTrackedCard();
    await db.insertCategory({
      id: 'tech',
      name: 'Tech',
      cat_group: 'expenses',
    });
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -5000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(5000);

    await accountsApp.handlers['account-pay-tracked-card']({
      accountId: 'card',
      fromAccountId: 'checking',
      amount: 4000,
      date: '2017-01-15',
    });
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(5000);

    await accountsApp.handlers['account-pay-tracked-card']({
      accountId: 'card',
      fromAccountId: 'checking',
      amount: 2000,
      date: '2017-01-16',
    });
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(3000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
  });

  it('defaults to unfunded when reserved is zero', async () => {
    await setupTrackedCard();
    await accountsApp.handlers['account-pay-tracked-card']({
      accountId: 'card',
      fromAccountId: 'checking',
      amount: 4000,
      date: '2017-01-15',
    });
    await db.insertCategory({
      id: 'tech',
      name: 'Tech',
      cat_group: 'expenses',
    });
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -2500,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(2500);

    const result = await accountsApp.handlers['account-pay-tracked-card']({
      accountId: 'card',
      fromAccountId: 'checking',
      date: '2017-01-16',
    });
    await sheet.waitOnSpreadsheet();

    expect(result.amount).toBe(2500);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(0);
  });

  it('rejects a zero or negative amount', async () => {
    await setupTrackedCard();

    await expect(
      accountsApp.handlers['account-pay-tracked-card']({
        accountId: 'card',
        fromAccountId: 'checking',
        amount: 0,
        date: '2017-01-15',
      }),
    ).rejects.toThrow('greater than zero');
  });

  it('rejects paying from the card itself', async () => {
    await setupTrackedCard();

    await expect(
      accountsApp.handlers['account-pay-tracked-card']({
        accountId: 'card',
        fromAccountId: 'card',
        amount: 4000,
        date: '2017-01-15',
      }),
    ).rejects.toThrow('different account');
  });

  it('rejects an untracked card', async () => {
    await setupTrackedCard();
    await accountsApp.handlers['account-update']({
      id: 'card',
      debt_tracking: 0,
    });

    await expect(
      accountsApp.handlers['account-pay-tracked-card']({
        accountId: 'card',
        fromAccountId: 'checking',
        amount: 4000,
        date: '2017-01-15',
      }),
    ).rejects.toThrow('tracked credit card');
  });

  it('rejects paying from an off-budget account', async () => {
    await setupTrackedCard();
    await db.insertAccount({
      id: 'brokerage',
      name: 'Brokerage',
      offbudget: 1,
    });

    await expect(
      accountsApp.handlers['account-pay-tracked-card']({
        accountId: 'card',
        fromAccountId: 'brokerage',
        amount: 4000,
        date: '2017-01-15',
      }),
    ).rejects.toThrow('on-budget');
  });
});
