import { app as accountsApp } from '#server/accounts/app';
import { setBudget } from '#server/budget/actions';
import { app as budgetApp } from '#server/budget/app';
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
const nextMonth = '2017-02';

async function setupEnvelopeBudget({
  debtTracking = 1,
}: {
  debtTracking?: number;
} = {}) {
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
  await db.insertCategory({
    id: 'tech',
    name: 'Tech',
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
    debt_tracking: debtTracking,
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
  await sheet.waitOnSpreadsheet();
}

async function payCard(amount: number, date = '2017-01-15') {
  await accountsApp.handlers['account-pay-tracked-card']({
    accountId: 'card',
    fromAccountId: 'checking',
    amount,
    date,
  });
  await sheet.waitOnSpreadsheet();
}

describe('account paydown and extra payment', () => {
  it('shows Funded vs Planned remaining and follows uncovered balance when paying', async () => {
    await setupEnvelopeBudget();
    await setBudget({ category: 'clothes', month, amount: 10000 });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await db.insertTransaction({
      date: '2017-01-11',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 2500,
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBeforePay = sheet.getCellValue(jan, 'to-budget');

    expect(sheet.getCellValue(jan, 'card-funded-remaining-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-planned-remaining-card')).toBe(2500);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(6500);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(347500);

    await payCard(6500);
    expect(sheet.getCellValue(jan, 'card-funded-remaining-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-planned-remaining-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(347500);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBeforePay);

    await payCard(50000, '2017-01-16');
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(297500);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBeforePay);
    expect(sheet.getCellValue(jan, 'leftover-tech')).toBe(-350000);
  });

  it('carries reduced Uncovered into the next month', async () => {
    await setupEnvelopeBudget();
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();
    await payCard(50000);

    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(300000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
  });

  it('floors Uncovered at zero when extra payment exceeds remaining uncovered', async () => {
    await setupEnvelopeBudget();
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -5000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    await payCard(5000);
    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(0);

    await expect(
      accountsApp.handlers['account-pay-tracked-card']({
        accountId: 'card',
        fromAccountId: 'checking',
        amount: 1000,
        date: '2017-01-16',
      }),
    ).rejects.toThrow('reserved plus uncovered');
  });

  it('does not consume To Budget when storing a paydown plan', async () => {
    await setupEnvelopeBudget();
    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await accountsApp.handlers['account-card-set-minimum']({
      accountId: 'card',
      minimumPayment: 2500,
      month,
    });
    await accountsApp.handlers['account-card-set-paydown-plan']({
      accountId: 'card',
      monthlyExtra: 5000,
      targetMonth: '2018-06',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
    expect(sheet.getCellValue(jan, 'card-planned-card')).toBe(0);

    const meta = await accountsApp.handlers['account-card-get-meta']({
      accountId: 'card',
    });
    expect(meta?.minimum_payment).toBe(2500);
    expect(meta?.plan_monthly_extra).toBe(5000);
    expect(meta?.plan_target_month).toBe(201806);
  });

  it('clears a paydown plan without assigning Planned', async () => {
    await setupEnvelopeBudget();
    await accountsApp.handlers['account-card-set-paydown-plan']({
      accountId: 'card',
      monthlyExtra: 5000,
      targetMonth: '2018-06',
    });
    await accountsApp.handlers['account-card-set-paydown-plan']({
      accountId: 'card',
      monthlyExtra: null,
      targetMonth: null,
    });

    const meta = await accountsApp.handlers['account-card-get-meta']({
      accountId: 'card',
    });
    expect(meta?.plan_monthly_extra).toBeNull();
    expect(meta?.plan_target_month).toBeNull();
  });
});

describe('account paydown with tracking off', () => {
  it('rejects pay, minimum, and plan on a tracking-off card', async () => {
    await setupEnvelopeBudget({ debtTracking: 0 });
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);

    await expect(
      accountsApp.handlers['account-pay-tracked-card']({
        accountId: 'card',
        fromAccountId: 'checking',
        amount: 1000,
        date: '2017-01-15',
      }),
    ).rejects.toThrow('tracked credit card');

    await expect(
      accountsApp.handlers['account-card-set-minimum']({
        accountId: 'card',
        minimumPayment: 2500,
        month,
      }),
    ).rejects.toThrow('tracked on-budget credit cards');

    await expect(
      accountsApp.handlers['account-card-set-paydown-plan']({
        accountId: 'card',
        monthlyExtra: 5000,
        targetMonth: '2018-06',
      }),
    ).rejects.toThrow('tracked on-budget credit cards');
  });

  it('does not create Uncovered from an extra transfer when tracking is off', async () => {
    await setupEnvelopeBudget({ debtTracking: 0 });
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await db.insertTransaction({
      id: 'pay-out',
      date: '2017-01-15',
      account: 'checking',
      amount: -50000,
      transfer_id: 'pay-in',
    });
    await db.insertTransaction({
      id: 'pay-in',
      date: '2017-01-15',
      account: 'card',
      amount: 50000,
      transfer_id: 'pay-out',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(0);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);
  });
});

describe('account paydown edge cases', () => {
  it('rejects a negative minimum or plan extra', async () => {
    await setupEnvelopeBudget();

    await expect(
      accountsApp.handlers['account-card-set-minimum']({
        accountId: 'card',
        minimumPayment: -1,
        month,
      }),
    ).rejects.toThrow('cannot be negative');

    await expect(
      accountsApp.handlers['account-card-set-paydown-plan']({
        accountId: 'card',
        monthlyExtra: -100,
        targetMonth: null,
      }),
    ).rejects.toThrow('cannot be negative');
  });

  it('rejects a malformed target month', async () => {
    await setupEnvelopeBudget();

    await expect(
      accountsApp.handlers['account-card-set-paydown-plan']({
        accountId: 'card',
        monthlyExtra: 1000,
        targetMonth: 'June 2018',
      }),
    ).rejects.toThrow('YYYY-MM');
  });

  it('upgrades an existing debt cell so extra payment reduces Uncovered', async () => {
    await setupEnvelopeBudget();
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    sheet.get().voidCell(jan, 'card-debt-card');
    sheet.get().createDynamic(jan, 'card-debt-card', {
      initialValue: 0,
      dependencies: [
        'card-unfunded-card',
        `${monthUtils.sheetForMonth('2016-12')}!card-debt-card`,
      ],
      run: (unfunded: unknown, prevDebt: unknown) =>
        Math.max(0, Number(unfunded) + Number(prevDebt)),
    });
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);

    await payCard(50000);
    // Stale formula ignores the extra payment
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);

    await createAllBudgets();
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(300000);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(300000);
  });
});
