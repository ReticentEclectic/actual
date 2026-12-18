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

describe('Uncovered as uncovered card balance', () => {
  it('equals amount owed minus Payment Available after unfunded spend', async () => {
    await setupEnvelopeBudget();
    await setBudget({ category: 'clothes', month, amount: 10000 });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(350000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);
    expect(sheet.getCellValue(jan, 'leftover-tech')).toBe(-350000);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(350000);
  });

  it('stays below historical unbudgeted spend when opening credit is in the balance', async () => {
    await setupEnvelopeBudget();
    await db.insertTransaction({
      date: '2017-01-02',
      account: 'card',
      amount: 108812,
      category: 'salary',
    });
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -142540,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(142540);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(33728);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
  });

  it('drops Uncovered when income is deposited on the card', async () => {
    await setupEnvelopeBudget();
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);

    await db.insertTransaction({
      date: '2017-01-20',
      account: 'card',
      amount: 50000,
      category: 'salary',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(350000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(300000);
  });

  it('leaves Uncovered unchanged when reserved Funded money is paid', async () => {
    await setupEnvelopeBudget();
    await setBudget({ category: 'tech', month, amount: 10000 });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -15000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(10000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(5000);

    await payCard(10000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(5000);
  });

  it('reduces Uncovered when an extra payment lowers the balance', async () => {
    await setupEnvelopeBudget();
    await setBudget({ category: 'tech', month, amount: 10000 });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -15000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();
    await payCard(13000);

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(2000);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(2000);
  });

  it('reduces Uncovered when Planned assign raises Payment Available', async () => {
    await setupEnvelopeBudget();
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);

    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 5000,
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-planned-remaining-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(345000);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(
      Number(toBudgetBefore) - 5000,
    );
  });

  it('records Uncovered for the owed remainder after a positive-to-negative crossing', async () => {
    await setupEnvelopeBudget();
    await db.insertTransaction({
      id: 'pay-out',
      date: '2017-01-05',
      account: 'checking',
      amount: -100000,
      transfer_id: 'pay-in',
    });
    await db.insertTransaction({
      id: 'pay-in',
      date: '2017-01-05',
      account: 'card',
      amount: 100000,
      transfer_id: 'pay-out',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(0);

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(350000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(250000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
  });

  it('moves Uncovered when a later-month refund raises the balance', async () => {
    await setupEnvelopeBudget();
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-02-08',
      account: 'card',
      amount: 50000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(300000);
  });

  it('keeps category leftover and still excludes unfunded spend from To Budget', async () => {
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
    expect(sheet.getCellValue(jan, 'leftover-tech')).toBe(-350000);
    expect(sheet.getCellValue(feb, 'leftover-tech')).toBe(0);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-unfunded-cat-tech')).toBe(350000);
  });
});

describe('Uncovered with tracking off', () => {
  it('stays zero and still takes next month To Budget', async () => {
    await setupEnvelopeBudget({ debtTracking: 0 });
    await db.insertTransaction({
      date: '2017-01-02',
      account: 'card',
      amount: 100000,
      category: 'salary',
    });
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);
  });

  it('starts showing uncovered balance after tracking is turned on', async () => {
    await setupEnvelopeBudget({ debtTracking: 0 });
    await db.insertTransaction({
      date: '2017-01-02',
      account: 'card',
      amount: 100000,
      category: 'salary',
    });
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);

    await accountsApp.handlers['account-update']({
      id: 'card',
      debt_tracking: 1,
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(250000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(250000);
  });
});
