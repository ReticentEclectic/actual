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
  await setBudget({ category: 'clothes', month, amount: 10000 });
  await sheet.waitOnSpreadsheet();
}

describe('budget Planned card payment assign', () => {
  it('assigns Planned on the budget and reduces To Budget', async () => {
    await setupEnvelopeBudget();

    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 5000,
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-planned-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-group-planned')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-planned-remaining-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-funded-remaining-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(
      number(toBudgetBefore) - 5000,
    );
  });

  it('adds Planned on top of Funded reserved without double-counting Funded in To Budget', async () => {
    await setupEnvelopeBudget();

    const jan = monthUtils.sheetForMonth(month);
    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const toBudgetAfterFunded = sheet.getCellValue(jan, 'to-budget');
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);

    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 2500,
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-funded-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-planned-card')).toBe(2500);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(6500);
    expect(sheet.getCellValue(jan, 'card-funded-remaining-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-planned-remaining-card')).toBe(2500);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(
      number(toBudgetAfterFunded) - 2500,
    );
  });

  it('lets the user change and clear Planned', async () => {
    await setupEnvelopeBudget();
    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 5000,
    });
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(jan, 'card-planned-card')).toBe(5000);

    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 3000,
    });
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(jan, 'card-planned-card')).toBe(3000);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(
      number(toBudgetBefore) - 3000,
    );

    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 0,
    });
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(jan, 'card-planned-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
  });

  it('spends Funded before Planned when the card is paid', async () => {
    await setupEnvelopeBudget();
    const jan = monthUtils.sheetForMonth(month);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 2500,
    });
    await sheet.waitOnSpreadsheet();

    await accountsApp.handlers['account-pay-tracked-card']({
      accountId: 'card',
      fromAccountId: 'checking',
      amount: 5000,
      date: '2017-01-15',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-funded-remaining-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-planned-remaining-card')).toBe(1500);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(1500);
  });

  it('carries unpaid Planned into the next month without a new Planned assign', async () => {
    await setupEnvelopeBudget();
    const feb = monthUtils.sheetForMonth('2017-02');

    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 5000,
    });
    await sheet.waitOnSpreadsheet();

    // Leftover reserved carries; February has no Planned budgeted amount
    // so card-group-planned does not consume February To Budget again.
    expect(sheet.getCellValue(feb, 'card-reserved-card')).toBe(5000);
    expect(sheet.getCellValue(feb, 'card-planned-card')).toBe(0);
    expect(sheet.getCellValue(feb, 'card-planned-remaining-card')).toBe(5000);
    expect(sheet.getCellValue(feb, 'card-group-planned')).toBe(0);
  });

  it('rejects Planned assign when tracking is off', async () => {
    await setupEnvelopeBudget({ debtTracking: 0 });

    await expect(
      budgetApp.handlers['budget/card-planned-amount']({
        account: 'card',
        month,
        amount: 5000,
      }),
    ).rejects.toThrow(/tracked on-budget credit cards/);

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-planned-card') ?? 0).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card') ?? 0).toBe(0);
  });

  it('hides Planned from totals when tracking is turned off', async () => {
    await setupEnvelopeBudget();
    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await budgetApp.handlers['budget/card-planned-amount']({
      account: 'card',
      month,
      amount: 5000,
    });
    await sheet.waitOnSpreadsheet();
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(
      number(toBudgetBefore) - 5000,
    );

    await accountsApp.handlers['account-update']({
      id: 'card',
      debt_tracking: 0,
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-group-planned')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
  });

  it('rejects Planned assign on checking accounts', async () => {
    await setupEnvelopeBudget();

    await expect(
      budgetApp.handlers['budget/card-planned-amount']({
        account: 'checking',
        month,
        amount: 5000,
      }),
    ).rejects.toThrow(/tracked on-budget credit cards/);
  });

  it('rejects negative Planned amounts', async () => {
    await setupEnvelopeBudget();

    await expect(
      budgetApp.handlers['budget/card-planned-amount']({
        account: 'card',
        month,
        amount: -100,
      }),
    ).rejects.toThrow(/cannot be negative/);
  });
});

function number(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}
