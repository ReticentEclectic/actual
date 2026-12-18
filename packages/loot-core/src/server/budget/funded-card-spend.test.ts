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

async function setupEnvelopeBudget({
  extraCategories = [],
  extraAccounts = [],
}: {
  extraCategories?: Array<{ id: string; name: string }>;
  extraAccounts?: Array<{
    id: string;
    name: string;
    type?: string;
    debt_tracking?: number;
    offbudget?: number;
  }>;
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
    debt_tracking: 1,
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

async function incomeAndBudget(
  clothes = 10000,
  extras: Record<string, number> = {},
) {
  await db.insertTransaction({
    date: '2017-01-01',
    account: 'checking',
    amount: 200000,
    category: 'salary',
  });
  await setBudget({ category: 'clothes', month, amount: clothes });
  for (const [category, amount] of Object.entries(extras)) {
    await setBudget({ category, month, amount });
  }
  await sheet.waitOnSpreadsheet();
}

describe('funded card spend reserved to pay', () => {
  it('moves funded category spend into reserved-to-pay and leaves To Budget alone', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'sum-amount-clothes')).toBe(-4000);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(6000);
    expect(sheet.getCellValue(jan, 'card-funded-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-group-reserved')).toBe(4000);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
  });

  it('does not change To Budget when more funded spend is added', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();
    await db.insertTransaction({
      date: '2017-01-12',
      account: 'card',
      amount: -2500,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(6500);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(3500);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
  });

  it('keeps spend in the original category', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'sum-amount-clothes')).toBe(-4000);
    expect(sheet.getCellValue(jan, 'total-spent')).toBe(-4000);
  });

  it('only reserves the funded slice of mixed spend', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth('2017-02');
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -15000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(10000);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(-5000);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
    expect(sheet.getCellValue(jan, 'card-unfunded-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-debt-card')).toBe(5000);
    expect(sheet.getCellValue(feb, 'last-month-overspent')).toBe(0);
  });

  it('lets checking spend consume capacity before the card', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-08',
      account: 'checking',
      amount: -6000,
      category: 'clothes',
    });
    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -5000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(-1000);
  });

  it('reserves independently per tracked card', async () => {
    await setupEnvelopeBudget({
      extraAccounts: [
        { id: 'amex', name: 'Amex', type: 'credit', debt_tracking: 1 },
      ],
    });
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'amex',
      amount: -4000,
      category: 'clothes',
    });
    await db.insertTransaction({
      date: '2017-01-11',
      account: 'card',
      amount: -3000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-amex')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(3000);
    expect(sheet.getCellValue(jan, 'card-group-reserved')).toBe(7000);
  });

  it('sums funded spend from more than one category', async () => {
    await setupEnvelopeBudget({
      extraCategories: [{ id: 'food', name: 'Food' }],
    });
    await incomeAndBudget(10000, { food: 5000 });

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await db.insertTransaction({
      date: '2017-01-11',
      account: 'card',
      amount: -3000,
      category: 'food',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'sum-amount-clothes')).toBe(-4000);
    expect(sheet.getCellValue(jan, 'sum-amount-food')).toBe(-3000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(7000);
  });

  it('carries reserved-to-pay into the next month', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth('2017-02');
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);
    expect(sheet.getCellValue(feb, 'card-funded-card')).toBe(0);
    expect(sheet.getCellValue(feb, 'card-reserved-card')).toBe(4000);
  });

  it('does not reserve uncategorized card spend', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'sum-amount-clothes')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
  });

  it('does not reserve transfers onto the card', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'checking',
      amount: -4000,
      transfer_id: 'xfer-1',
    });
    await db.insertTransaction({
      id: 'xfer-1',
      date: '2017-01-10',
      account: 'card',
      amount: 4000,
      transfer_id: 'xfer-1',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'sum-amount-clothes')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(4000);
  });

  it('reserves split children that are categorized to a funded envelope', async () => {
    await setupEnvelopeBudget({
      extraCategories: [{ id: 'food', name: 'Food' }],
    });
    await incomeAndBudget(10000, { food: 8000 });

    await db.insertTransaction({
      id: 'parent',
      date: '2017-01-10',
      account: 'card',
      amount: -7000,
      is_parent: 1,
    });
    await db.insertTransaction({
      id: 'child-clothes',
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
      is_child: 1,
      parent_id: 'parent',
    });
    await db.insertTransaction({
      id: 'child-food',
      date: '2017-01-10',
      account: 'card',
      amount: -3000,
      category: 'food',
      is_child: 1,
      parent_id: 'parent',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'sum-amount-clothes')).toBe(-4000);
    expect(sheet.getCellValue(jan, 'sum-amount-food')).toBe(-3000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(7000);
  });

  it('drops reserved-to-pay when the spend transaction is deleted', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    const id = await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    await db.deleteTransaction({ id });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(10000);
  });

  it('starts reserving when tracking is turned on after funded spend', async () => {
    await setupEnvelopeBudget();
    await accountsApp.handlers['account-update']({
      id: 'card',
      debt_tracking: 0,
    });
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);

    await accountsApp.handlers['account-update']({
      id: 'card',
      debt_tracking: 1,
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(6000);
  });

  it('does not reserve spend on an off-budget credit card', async () => {
    await setupEnvelopeBudget({
      extraAccounts: [
        {
          id: 'store',
          name: 'Store card',
          type: 'credit',
          debt_tracking: 1,
          offbudget: 1,
        },
      ],
    });
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'store',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'sum-amount-clothes')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(10000);
  });

  it('creates reserved cells when a tracked card is added after the budget exists', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    const id = await accountsApp.handlers['account-create']({
      name: 'Amex',
      type: 'credit',
    });
    await accountsApp.handlers['account-update']({
      id,
      debt_tracking: 1,
    });
    await db.insertTransaction({
      date: '2017-01-10',
      account: id,
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, `card-reserved-${id}`)).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-group-reserved')).toBe(4000);
  });

  it('clears reserved-to-pay when tracking is turned off', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    await accountsApp.handlers['account-update']({
      id: 'card',
      debt_tracking: 0,
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-funded-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(6000);
  });
});

describe('tracking off keeps current credit card budget behavior', () => {
  async function setupUntracked() {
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
    await db.insertAccount({ id: 'card', name: 'Visa', type: 'credit' });

    db.runQuery(
      "INSERT INTO preferences (id, value) VALUES ('budgetType', ?)",
      ['envelope'],
    );
    await sheet.loadSpreadsheet(db);
    sheet.get().meta().budgetType = 'envelope';
    await createAllBudgets();
  }

  it('does not reserve funded spend on an untracked card', async () => {
    await setupUntracked();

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
    expect(sheet.getCellValue(jan, 'sum-amount-food')).toBe(-4000);
    expect(sheet.getCellValue(jan, 'leftover-food')).toBe(6000);
    expect(sheet.getCellValue(jan, 'card-funded-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-group-reserved')).toBe(0);
  });

  it('still pulls next month To Budget when an untracked card overspends', async () => {
    await setupUntracked();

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
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
  });

  it("keeps today's transfer behavior when paying an untracked card", async () => {
    await setupUntracked();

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
    const leftoverBefore = sheet.getCellValue(jan, 'leftover-food');
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await db.insertTransaction({
      id: 'pay-out',
      date: '2017-01-15',
      account: 'checking',
      amount: -4000,
      transfer_id: 'pay-in',
    });
    await db.insertTransaction({
      id: 'pay-in',
      date: '2017-01-15',
      account: 'card',
      amount: 4000,
      transfer_id: 'pay-out',
    });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'leftover-food')).toBe(leftoverBefore);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
    expect(sheet.getCellValue(jan, 'sum-amount-food')).toBe(-4000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(0);
  });
});

async function payCard({
  amount,
  date = '2017-01-15',
  cardId = 'card',
  fromId = 'checking',
}: {
  amount: number;
  date?: string;
  cardId?: string;
  fromId?: string;
}) {
  const suffix = `${cardId}-${date}-${amount}-${Math.random().toString(16).slice(2)}`;
  const outId = `pay-out-${suffix}`;
  const inId = `pay-in-${suffix}`;
  await db.insertTransaction({
    id: outId,
    date,
    account: fromId,
    amount: -amount,
    transfer_id: inId,
  });
  await db.insertTransaction({
    id: inId,
    date,
    account: cardId,
    amount,
    transfer_id: outId,
  });
  await sheet.waitOnSpreadsheet();
  return { outId, inId };
}

describe('paying a tracked card spends reserved-to-pay', () => {
  it('zeros reserved when the funded amount is paid', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const toBudgetBefore = sheet.getCellValue(jan, 'to-budget');

    await payCard({ amount: 4000 });

    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-funded-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-group-reserved')).toBe(0);
    expect(sheet.getCellValue(jan, 'sum-amount-clothes')).toBe(-4000);
    expect(sheet.getCellValue(jan, 'leftover-clothes')).toBe(6000);
    expect(sheet.getCellValue(jan, 'to-budget')).toBe(toBudgetBefore);
  });

  it('reduces reserved by a partial payment', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();
    await payCard({ amount: 1500 });

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(1500);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(2500);
    expect(sheet.getCellValue(jan, 'card-group-reserved')).toBe(2500);
  });

  it('clamps reserved at zero when payment is more than reserved', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();
    await payCard({ amount: 6000 });

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(6000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);
  });

  it('spends carried reserved in a later month', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    const feb = monthUtils.sheetForMonth('2017-02');
    expect(sheet.getCellValue(feb, 'card-reserved-card')).toBe(4000);

    await payCard({ amount: 4000, date: '2017-02-05' });

    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(0);
    expect(sheet.getCellValue(feb, 'card-funded-card')).toBe(0);
    expect(sheet.getCellValue(feb, 'card-paid-card')).toBe(4000);
    expect(sheet.getCellValue(feb, 'card-reserved-card')).toBe(0);
  });

  it('restores reserved when the payment transfer is deleted', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();
    const { inId, outId } = await payCard({ amount: 4000 });

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(0);

    await db.deleteTransaction({ id: inId });
    await db.deleteTransaction({ id: outId });
    await sheet.waitOnSpreadsheet();

    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);
  });

  it('updates reserved when the payment amount changes', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();
    const { inId, outId } = await payCard({ amount: 4000 });

    await db.updateTransaction({ id: inId, amount: 2500 });
    await db.updateTransaction({ id: outId, amount: -2500 });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(2500);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(1500);
  });

  it('sums more than one payment in the same month', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -7000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();
    await payCard({ amount: 2000, date: '2017-01-16' });
    await payCard({ amount: 3000, date: '2017-01-20' });

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(5000);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(2000);
  });

  it('does not spend reserved on a cash advance off the card', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();

    await db.insertTransaction({
      id: 'advance-out',
      date: '2017-01-16',
      account: 'card',
      amount: -2500,
      transfer_id: 'advance-in',
    });
    await db.insertTransaction({
      id: 'advance-in',
      date: '2017-01-16',
      account: 'checking',
      amount: 2500,
      transfer_id: 'advance-out',
    });
    await sheet.waitOnSpreadsheet();

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-paid-card')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(4000);
  });

  it('pays only the card that received the transfer', async () => {
    await setupEnvelopeBudget({
      extraAccounts: [
        { id: 'amex', name: 'Amex', type: 'credit', debt_tracking: 1 },
      ],
    });
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'amex',
      amount: -4000,
      category: 'clothes',
    });
    await db.insertTransaction({
      date: '2017-01-11',
      account: 'card',
      amount: -3000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();
    await payCard({ amount: 4000, cardId: 'amex' });

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'card-reserved-amex')).toBe(0);
    expect(sheet.getCellValue(jan, 'card-reserved-card')).toBe(3000);
    expect(sheet.getCellValue(jan, 'card-group-reserved')).toBe(3000);
  });

  it('keeps spend in the original category after a payment', async () => {
    await setupEnvelopeBudget();
    await incomeAndBudget(10000);

    await db.insertTransaction({
      date: '2017-01-10',
      account: 'card',
      amount: -4000,
      category: 'clothes',
    });
    await sheet.waitOnSpreadsheet();
    await payCard({ amount: 4000 });

    const jan = monthUtils.sheetForMonth(month);
    expect(sheet.getCellValue(jan, 'sum-amount-clothes')).toBe(-4000);
    expect(sheet.getCellValue(jan, 'total-spent')).toBe(-4000);
  });
});
