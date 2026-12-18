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

async function trackingFlag(id: string) {
  const row = await db.first<Pick<db.DbAccount, 'debt_tracking'>>(
    'SELECT debt_tracking FROM accounts WHERE id = ?',
    [id],
  );
  return row?.debt_tracking ?? 0;
}

const trackingRejected = /open on-budget credit card accounts/;

describe('credit card tracking opt-in', () => {
  it('stores a credit type from account-create', async () => {
    const id = await accountsApp.handlers['account-create']({
      name: 'HSBC',
      type: 'credit',
    });

    const row = await db.first<Pick<db.DbAccount, 'type'>>(
      'SELECT type FROM accounts WHERE id = ?',
      [id],
    );
    expect(row?.type).toBe('credit');
  });

  it('stores a checking type from account-create', async () => {
    const id = await accountsApp.handlers['account-create']({
      name: 'Bank of America',
      type: 'checking',
    });

    const row = await db.first<Pick<db.DbAccount, 'type'>>(
      'SELECT type FROM accounts WHERE id = ?',
      [id],
    );
    expect(row?.type).toBe('checking');
  });

  it('leaves type empty when account-create omits it', async () => {
    const id = await accountsApp.handlers['account-create']({
      name: 'Old Account',
    });

    const row = await db.first<Pick<db.DbAccount, 'type'>>(
      'SELECT type FROM accounts WHERE id = ?',
      [id],
    );
    expect(row?.type == null || row.type === '').toBe(true);
  });

  it('rejects an unknown type on account-create', async () => {
    await expect(
      accountsApp.handlers['account-create']({
        name: 'Mystery',
        type: 'loan',
      }),
    ).rejects.toThrow('Invalid account type');
  });

  it('updates type on an existing account', async () => {
    await db.insertAccount({
      id: 'visa',
      name: 'Visa',
      type: 'credit',
    });

    await accountsApp.handlers['account-update']({
      id: 'visa',
      type: 'checking',
    });

    const row = await db.first<Pick<db.DbAccount, 'type'>>(
      'SELECT type FROM accounts WHERE id = ?',
      ['visa'],
    );
    expect(row?.type).toBe('checking');
  });

  it('sets a type on an account that did not have one', async () => {
    await db.insertAccount({ id: 'old', name: 'Old Checking' });

    await accountsApp.handlers['account-update']({
      id: 'old',
      type: 'checking',
    });

    const row = await db.first<Pick<db.DbAccount, 'type'>>(
      'SELECT type FROM accounts WHERE id = ?',
      ['old'],
    );
    expect(row?.type).toBe('checking');
  });

  it('rejects an unknown type on account-update', async () => {
    await db.insertAccount({ id: 'visa', name: 'Visa', type: 'credit' });

    await expect(
      accountsApp.handlers['account-update']({
        id: 'visa',
        type: 'loan',
      }),
    ).rejects.toThrow('Invalid account type');
  });

  it('leaves an empty type alone until the user sets one', async () => {
    await db.insertAccount({ id: 'old', name: 'Old Checking' });

    await accountsApp.handlers['account-update']({
      id: 'old',
      name: 'Old Checking renamed',
    });

    const row = await db.first<Pick<db.DbAccount, 'type' | 'name'>>(
      'SELECT type, name FROM accounts WHERE id = ?',
      ['old'],
    );
    expect(row?.name).toBe('Old Checking renamed');
    expect(row?.type == null || row.type === '').toBe(true);
  });

  it('turns tracking off when a tracked card is changed away from credit', async () => {
    await db.insertAccount({
      id: 'visa',
      name: 'Visa',
      type: 'credit',
      debt_tracking: 1,
    });

    await accountsApp.handlers['account-update']({
      id: 'visa',
      type: 'checking',
    });

    const row = await db.first<Pick<db.DbAccount, 'type' | 'debt_tracking'>>(
      'SELECT type, debt_tracking FROM accounts WHERE id = ?',
      ['visa'],
    );
    expect(row?.type).toBe('checking');
    expect(row?.debt_tracking).toBe(0);
    expect(
      (await accountsApp.handlers['accounts-get']()).find(
        account => account.id === 'visa',
      )?.debt_tracking,
    ).toBe(0);
  });

  it('turns tracking off even if the type change still asks to keep it on', async () => {
    await db.insertAccount({
      id: 'visa',
      name: 'Visa',
      type: 'credit',
      debt_tracking: 1,
    });

    await accountsApp.handlers['account-update']({
      id: 'visa',
      type: 'savings',
      debt_tracking: 1,
    });

    expect(await trackingFlag('visa')).toBe(0);
  });

  it('defaults tracking off on new on-budget credit cards', async () => {
    await db.insertAccount({ id: 'card', name: 'Visa', type: 'credit' });

    const accounts = await accountsApp.handlers['accounts-get']();
    expect(accounts.find(account => account.id === 'card')?.debt_tracking).toBe(
      0,
    );
    expect(await trackingFlag('card')).toBe(0);
  });

  it('turns tracking on for one on-budget card and leaves others off', async () => {
    await db.insertAccount({ id: 'visa', name: 'Visa', type: 'credit' });
    await db.insertAccount({ id: 'amex', name: 'Amex', type: 'credit' });
    await db.insertAccount({
      id: 'checking',
      name: 'Checking',
      type: 'checking',
    });

    await accountsApp.handlers['account-update']({
      id: 'visa',
      debt_tracking: 1,
    });

    const accounts = await accountsApp.handlers['accounts-get']();
    expect(accounts.find(account => account.id === 'visa')?.debt_tracking).toBe(
      1,
    );
    expect(accounts.find(account => account.id === 'amex')?.debt_tracking).toBe(
      0,
    );
    expect(
      accounts.find(account => account.id === 'checking')?.debt_tracking,
    ).toBe(0);
    expect(await trackingFlag('visa')).toBe(1);
    expect(await trackingFlag('amex')).toBe(0);
  });

  it('keeps the tracking setting after accounts are loaded again', async () => {
    await db.insertAccount({ id: 'visa', name: 'Visa', type: 'credit' });
    await accountsApp.handlers['account-update']({
      id: 'visa',
      debt_tracking: 1,
    });

    expect(
      (await accountsApp.handlers['accounts-get']()).find(
        account => account.id === 'visa',
      )?.debt_tracking,
    ).toBe(1);

    expect(
      (await accountsApp.handlers['accounts-get']()).find(
        account => account.id === 'visa',
      )?.debt_tracking,
    ).toBe(1);
    expect(await trackingFlag('visa')).toBe(1);
  });

  it('rejects enabling tracking on a checking account', async () => {
    await db.insertAccount({
      id: 'checking',
      name: 'Bank of America',
      type: 'checking',
    });

    await expect(
      accountsApp.handlers['account-update']({
        id: 'checking',
        debt_tracking: 1,
      }),
    ).rejects.toThrow(trackingRejected);

    expect(await trackingFlag('checking')).toBe(0);
  });

  it('rejects enabling tracking on a savings account', async () => {
    await db.insertAccount({
      id: 'savings',
      name: 'Ally Savings',
      type: 'savings',
    });

    await expect(
      accountsApp.handlers['account-update']({
        id: 'savings',
        debt_tracking: 1,
      }),
    ).rejects.toThrow(trackingRejected);

    expect(await trackingFlag('savings')).toBe(0);
  });

  it('rejects enabling tracking on a closed credit card', async () => {
    await db.insertAccount({
      id: 'closed-card',
      name: 'Old Visa',
      type: 'credit',
      closed: 1,
    });

    await expect(
      accountsApp.handlers['account-update']({
        id: 'closed-card',
        debt_tracking: 1,
      }),
    ).rejects.toThrow(trackingRejected);

    expect(await trackingFlag('closed-card')).toBe(0);
  });

  it('keeps off-budget cards out of tracking', async () => {
    await db.insertAccount({
      id: 'brokerage',
      name: 'Brokerage',
      offbudget: 1,
      type: 'credit',
    });

    await expect(
      accountsApp.handlers['account-update']({
        id: 'brokerage',
        debt_tracking: 1,
      }),
    ).rejects.toThrow(trackingRejected);

    expect(await trackingFlag('brokerage')).toBe(0);
    expect(
      (await accountsApp.handlers['accounts-get']()).find(
        account => account.id === 'brokerage',
      )?.debt_tracking,
    ).toBe(0);
  });

  it('does not report tracking for an off-budget card if the column was set', async () => {
    await db.insertAccount({
      id: 'loan',
      name: 'Loan',
      offbudget: 1,
      type: 'credit',
      debt_tracking: 1,
    });

    expect(
      (await accountsApp.handlers['accounts-get']()).find(
        account => account.id === 'loan',
      )?.debt_tracking,
    ).toBe(0);
  });
});

describe('tracking off keeps current credit card budget behavior', () => {
  const month = '2017-01';

  async function setupEnvelopeBudget() {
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
      id: 'food',
      name: 'Food',
      cat_group: 'expenses',
    });
    await db.insertAccount({ id: 'checking', name: 'Checking' });
    await db.insertAccount({ id: 'card', name: 'Visa' });

    db.runQuery(
      "INSERT INTO preferences (id, value) VALUES ('budgetType', ?)",
      ['envelope'],
    );
    await sheet.loadSpreadsheet(db);
    sheet.get().meta().budgetType = 'envelope';
    await createAllBudgets();
  }

  it('reduces the category leftover when funded spend hits an untracked card', async () => {
    await setupEnvelopeBudget();

    await db.insertTransaction({
      date: '2017-01-01',
      account: 'checking',
      amount: 200000,
      category: 'salary',
    });
    await setBudget({ category: 'food', month, amount: 10000 });
    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'food',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth('2017-02');

    expect(sheet.getCellValue(jan, 'sum-amount-food')).toBe(-4000);
    expect(sheet.getCellValue(jan, 'leftover-food')).toBe(6000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(
      (await accountsApp.handlers['accounts-get']()).find(
        account => account.id === 'card',
      )?.debt_tracking,
    ).toBe(0);
  });

  it('still pulls next month To Budget when an untracked card overspends', async () => {
    await setupEnvelopeBudget();

    await db.insertTransaction({
      date: '2017-01-01',
      account: 'checking',
      amount: 200000,
      category: 'salary',
    });
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'food',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth('2017-02');

    expect(sheet.getCellValue(jan, 'leftover-food')).toBe(-350000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);
  });
});
