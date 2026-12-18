import { app as accountsApp } from '#server/accounts/app';
import { setBudget, setCategoryCarryover } from '#server/budget/actions';
import { createAllBudgets } from '#server/budget/base';
import { unfundedCategoryCellName } from '#server/budget/card-tracking';
import { createLastMonthOverspent } from '#server/budget/envelope';
import { flatten2, number, unflatten2 } from '#server/budget/util';
import * as db from '#server/db';
import { loadMappings } from '#server/db/mappings';
import * as sheet from '#server/sheet';
import { resolveName } from '#server/spreadsheet/util';
import * as monthUtils from '#shared/months';
import { safeNumber } from '#shared/util';

beforeEach(async () => {
  await global.emptyDatabase()();
  await loadMappings();
});

const month = '2017-01';
const nextMonth = '2017-02';

async function setupEnvelopeBudget({
  extraCategories = [],
  extraAccounts = [],
  debtTracking = 1,
}: {
  extraCategories?: Array<{ id: string; name: string }>;
  extraAccounts?: Array<{
    id: string;
    name: string;
    type?: string;
    debt_tracking?: number;
    offbudget?: number;
  }>;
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
    id: 'tech',
    name: 'Tech',
    cat_group: 'expenses',
  });
  for (const cat of extraCategories) {
    await db.insertCategory({
      id: cat.id,
      name: cat.name,
      cat_group: 'expenses',
    });
  }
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
  for (const account of extraAccounts) {
    await db.insertAccount(account);
  }

  db.runQuery("INSERT INTO preferences (id, value) VALUES ('budgetType', ?)", [
    'envelope',
  ]);
  await sheet.loadSpreadsheet(db);
  sheet.get().meta().budgetType = 'envelope';
  await createAllBudgets();
}

async function income(amount = 200000) {
  await db.insertTransaction({
    date: '2017-01-01',
    account: 'checking',
    amount,
    category: 'salary',
  });
  await sheet.waitOnSpreadsheet();
}

async function payCard(amount: number) {
  const suffix = `${amount}-${Math.random().toString(16).slice(2)}`;
  await db.insertTransaction({
    id: `pay-out-${suffix}`,
    date: '2017-01-15',
    account: 'checking',
    amount: -amount,
    transfer_id: `pay-in-${suffix}`,
  });
  await db.insertTransaction({
    id: `pay-in-${suffix}`,
    date: '2017-01-15',
    account: 'card',
    amount,
    transfer_id: `pay-out-${suffix}`,
  });
  await sheet.waitOnSpreadsheet();
}

describe('unfunded tracked card spend', () => {
  it('turns unfunded spend into unfunded debt this month without changing To Budget', async () => {
    await setupEnvelopeBudget();
    await income();

    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'sum-amount-tech')).toBe(-350000);
    expect(sheet.getCellValue(jan, 'leftover-tech')).toBe(-350000);
    expect(sheet.getCellValue(jan, 'card-funded-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(350000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);
    expect(sheet.getCellValue(jan, 'card-unfunded-cat-tech')).toBe(350000);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
  });

  it('does not take next month To Budget for unfunded tracked-card spend', async () => {
    await setupEnvelopeBudget();
    await income();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    const janToBudget = sheet.getCellValue(jan, 'to-budget');

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'leftover-tech')).toBe(-350000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(feb, 'to-budget')).toBe(janToBudget);
    expect(sheet.getCellValue(feb, 'leftover-tech')).toBe(0);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(350000);
    expect(sheet.getCellValue(feb, 'card-unfunded-card')).toBe(0);
  });

  it('only excludes the unfunded card slice when checking also overspends', async () => {
    await setupEnvelopeBudget({
      extraCategories: [{ id: 'food', name: 'Food' }],
    });
    await income();
    await setBudget({ category: 'food', month, amount: 10000 });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-01-08',
      account: 'checking',
      amount: -12000,
      category: 'food',
    });
    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -1000,
      category: 'food',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);

    expect(sheet.getCellValue(jan, 'leftover-food')).toBe(-3000);
    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(1000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(1000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-2000);
  });

  it('keeps funded reserved and records the unfunded remainder', async () => {
    await setupEnvelopeBudget();
    await income();
    await setBudget({ category: 'tech', month, amount: 10000 });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -15000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(10000);
    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'leftover-tech')).toBe(-5000);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(5000);
  });

  it('carries unfunded debt into the next month after more unfunded spend', async () => {
    await setupEnvelopeBudget();
    await income();

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-02-03',
      account: 'card',
      amount: -5000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    const mar = monthUtils.sheetForMonth('2017-03');

    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);
    expect(sheet.getCellValue(feb, 'card-unfunded-card')).toBe(5000);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(355000);
    expect(sheet.getCellValue(mar, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(mar, 'card-debt-card')).toBe(355000);
  });

  it('does not reduce unfunded debt when reserved Funded money is paid', async () => {
    await setupEnvelopeBudget();
    await income();
    await setBudget({ category: 'tech', month, amount: 10000 });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -15000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();
    await payCard(10000);

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(5000);
  });

  it('reduces unfunded debt when payment exceeds reserved', async () => {
    await setupEnvelopeBudget();
    await income();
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

  it('does not clamp unfunded debt to the account balance after opening credit', async () => {
    await setupEnvelopeBudget();
    await income();
    await db.insertTransaction({
      date: '2017-01-02',
      account: 'card',
      amount: 100000,
      category: 'salary',
    });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);

    await payCard(50000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(300000);
  });

  it('keeps next month leftover at zero without Rollover', async () => {
    await setupEnvelopeBudget();
    await income();

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(feb, 'leftover-tech')).toBe(0);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
  });

  it('still records unfunded debt when Rollover is on', async () => {
    await setupEnvelopeBudget();
    await income();
    await setCategoryCarryover({
      startMonth: month,
      category: 'tech',
      flag: true,
    });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(feb, 'leftover-tech')).toBe(-350000);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(350000);
  });
});

describe('unfunded spend with tracking off', () => {
  it('still pulls next month To Budget when tracking is off', async () => {
    await setupEnvelopeBudget({ debtTracking: 0 });
    await income();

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
    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(0);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);
    expect(sheet.getCellValue(feb, 'to-budget')).toBe(
      Number(sheet.getCellValue(jan, 'to-budget')) - 350000,
    );
  });

  it('starts taking next month To Budget again after tracking is turned off', async () => {
    await setupEnvelopeBudget();
    await income();

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);

    await accountsApp.handlers['account-update']({
      id: 'card',
      debt_tracking: 0,
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(0);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);
  });

  it('excludes unfunded spend from To Budget after tracking is turned on', async () => {
    await setupEnvelopeBudget({ debtTracking: 0 });
    await income();

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    const feb = monthUtils.sheetForMonth(nextMonth);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);

    await accountsApp.handlers['account-update']({
      id: 'card',
      debt_tracking: 1,
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(feb, 'card-debt-card')).toBe(350000);
  });
});

describe('last-month-overspent formula refresh', () => {
  function installLegacyLastMonthOverspent(
    jan: string,
    feb: string,
    categoryIds: string[],
  ) {
    sheet.get().voidCell(feb, 'last-month-overspent');
    sheet.get().createDynamic(feb, 'last-month-overspent', {
      initialValue: 0,
      refresh: true,
      dependencies: flatten2(
        categoryIds.map(id => [
          `${jan}!leftover-${id}`,
          `${jan}!carryover-${id}`,
        ]),
      ),
      run: (...data: unknown[]) => {
        const pairs = unflatten2(data);
        return safeNumber(
          pairs.reduce((total, [leftover, carryover]) => {
            if (carryover) {
              return total;
            }
            return total + Math.min(0, number(leftover));
          }, 0),
        );
      },
    });
  }

  it('replaces a stale 2-dep formula so unfunded card spend stays out of To Budget', async () => {
    await setupEnvelopeBudget();
    await income();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);

    installLegacyLastMonthOverspent(jan, feb, ['tech']);
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();

    // Stale formula still takes next month To Budget
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);
    expect(sheet.getCellValue(jan, 'card-unfunded-cat-tech')).toBe(350000);

    createLastMonthOverspent([{ id: 'tech' }], jan, feb);
    await sheet.waitOnSpreadsheet();

    const node = sheet.get().getNode(resolveName(feb, 'last-month-overspent'));
    expect(node._dependencies).toContain(
      resolveName(jan, unfundedCategoryCellName('tech')),
    );
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(feb, 'to-budget')).toBe(
      sheet.getCellValue(jan, 'to-budget'),
    );
  });

  it('createAllBudgets upgrades a stale formula without adding months', async () => {
    await setupEnvelopeBudget();
    await income();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth(nextMonth);

    installLegacyLastMonthOverspent(jan, feb, ['tech']);
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);

    await createAllBudgets();
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(350000);
  });

  it('excludes unfunded spend after a positive→negative card balance crossing', async () => {
    await setupEnvelopeBudget();
    await income();

    // Overpay leaves the card with a positive balance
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
    const feb = monthUtils.sheetForMonth(nextMonth);
    const before = sheet.getCellValue(feb, 'to-budget');

    installLegacyLastMonthOverspent(jan, feb, ['tech']);
    await sheet.waitOnSpreadsheet();

    // Spend crosses the card from +1000 to -2500
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -350000,
      category: 'tech',
    });
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(-350000);

    await createAllBudgets();
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-unfunded-cat-tech')).toBe(350000);
    // The earlier transfer is extra paid (no reserved), so unfunded
    // debt is 3500 spend minus 1000 extra — still not a balance clamp.
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(250000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
    expect(sheet.getCellValue(feb, 'to-budget')).toBe(before);
  });
});
