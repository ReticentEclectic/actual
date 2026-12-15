# Carrying Debt

When you have an outstanding negative balance that you are unable to pay in full, you are "carrying debt". We highly recommend that you do _not_ do this for any new spending, as it becomes easy to fall deeper into debt. Instead, follow the [Within the Budget](./index.md) strategy for new credit card purchases.

If you already carry a balance, Actual can track that debt for you without moving purchases out of their real spending categories. That keeps category reports accurate while you pay the card down.

Always fund your actual expense categories before you assign money toward card payments. That keeps the payoff plan sustainable.

## How Debt Tracking Works

Debt tracking is an account setting for on-budget credit cards. Spend stays in the categories you chose. Actual tracks payment intent and unfunded balances separately.

### Payment Available

Each debt-tracked card has a **Payment Available** ledger on the account (not a spending category):

- **Funded** — When you spend from a category that had Available dollars, those dollars move into Payment Available for that card. **To Budget** does not change (the money already left To Budget when you funded the category).
- **Planned** — Extra principal or paydown you assign from **To Budget** on the budget screen under **Card payments**.

Paying the card spends Payment Available **Funded first**, then Planned.

### Unfunded Debt

When card spend is not covered by category Available, Actual increases **Unfunded debt** on the account. That unfunded slice does **not** reduce next month's To Budget a second time.

### Category Rollover

**Rollover** on a category is optional. When Rollover is on, category overspend carries into the next month on that category so you can “pay yourself back” there. Debt tracking does **not** strip that carry-in. Unfunded card spend still becomes Unfunded debt on the account and still does not hit next month's To Budget twice.

### Where You Budget and Pay

| Surface     | What you do there                                                                 |
| ----------- | --------------------------------------------------------------------------------- |
| **Budget**  | Assign **Planned** dollars under **Card payments** (from To Budget).              |
| **Account** | See Unfunded debt, Payment Available (Funded vs Planned), pay CTAs, paydown plan. |

The account is for balances, plan configuration, and pay actions — not for budgeting money.

## Enable Debt Tracking

Debt tracking lives on the credit card account itself.

1. Open the credit card account.
2. Open the account menu (three-dot menu) and choose **Enable debt tracking**.
3. Follow the wizard:
   - **Replay history (recommended)** when you have been categorizing purchases normally and want Actual to estimate past unfunded card spend.
   - **Seed from a debt category** when you already used a manual debt category (see [Migrating From Manual Debt Categories](#migrating-from-manual-debt-categories)).
   - **Enter starting debt manually** when you need to enter the current owed balance yourself (for example, after an opening balance that history cannot explain).

Once tracking is on, the account shows **Unfunded debt**, **Payment Available** (Funded vs Planned), an optional **Minimum payment**, **pay CTAs**, an optional **Paydown plan**, **Extra paid this cycle**, and a short **Recent debt history** list. The budget shows a **Card payments** group for Planned assigns whenever a debt-tracked card is open.

## Assign Planned Payments on the Budget

Funded card spend already fills **Payment Available (Funded)** on the account. For **unfunded debt** and extra principal:

1. Open the **Budget** screen.
2. Find the **Card payments** group (one row per debt-tracked card).
3. Assign **Planned** dollars from To Budget into the card row.

Those Planned dollars become part of Payment Available on the account. They consume To Budget by design — you are choosing new funding for paydown.

## Account Paydown

On the credit card account:

1. Review **Unfunded debt** and **Payment Available** (Funded vs Planned remaining).
2. Optionally set a **Minimum payment** and a **Paydown plan** (monthly extra / target month). The plan is configuration only — assign Planned dollars on the budget to fulfill it.
3. Use **Pay Available**, **Pay minimum**, or **Pay…** to create a **debt-payment** transfer from a funding account.

## Categorize New Purchases Normally

Keep categorizing new purchases to their real categories — Groceries, Clothing, Transit, and so on — as long as those categories have available funds.

- Funded card spend stays in the category, fills **Payment Available (Funded)**, and does not increase unfunded debt.
- Unfunded card spend increases **Unfunded debt** for that account. The purchase category does not change.
- Interest and fees on the card also increase unfunded debt when they are not covered by budgeted funds.

This is the main improvement over the older manual approach: your spending reports stay honest while debt is tracked separately.

## Make a Debt Payment

1. Confirm **Payment Available** on the account covers what you intend to pay (assign Planned under **Card payments** on the budget first if you need extra principal).
2. On the account, choose **Pay Available**, **Pay minimum**, or **Pay…** and pick the funding account.
3. That creates a **Debt payment** transfer. You can also create a transfer manually and mark it as a debt payment.

A debt payment spends **Payment Available** (Funded first) and reduces **Unfunded debt** (down to zero) as appropriate. Same-budget transfers stay categoryless, as other on-budget transfers do.

## Refunds

- A refund in the **same month** as the original spend re-runs that month's debt math, so **Unfunded debt** and **Funded** payment Available reverse with the net spend.
- A refund in a **later month** first reduces **Unfunded debt**. Freed **Planned** dollars return to **To Budget** (Envelope) or unassign (Tracking). Any refund beyond that clears leftover prior-month **Funded** payment Available (without a second To Budget credit — the categorized refund already restored category capacity).

## Track Progress Over Time

- On the account page, use **Recent debt history** for month-by-month snapshots of that card.
- On the Reports dashboard, add a **Debt history** widget to see total **Unfunded debt** across debt-tracking accounts over time.

Category reports (custom reports, spending analysis, and similar) continue to group by the categories on your transactions. Debt tracking does not move spend into a debt category.

## Migrating From Manual Debt Categories

If you already followed the older "Credit Card Debt" category workaround:

1. Enable debt tracking on the card and choose **Seed from a debt category**.
2. Pick the category that held the outstanding debt balance.
3. Actual sets Unfunded debt from that category's current balance. Historical transaction categories are left alone.
4. Stop budgeting into the old debt category. Hide or delete it once you are comfortable with account **Unfunded debt** / **Payment Available** and budget **Card payments**.
5. Rollover on categories remains optional when you want overspend to stay in-category next month.

## Manual Debt Categories (Legacy Workaround)

Prefer [Enable Debt Tracking](#enable-debt-tracking) whenever you can. The steps below remain for budgets that cannot use debt tracking yet, or for readers of older guides.

:::note

This workaround recategorizes debt into dedicated categories with Rollover Overspending so negatives do not double-hit Available. That approach distorts category reports. Use it only when first-class debt tracking is unavailable.

:::

### Set Up Manual Debt Categories

- Create a **Credit Card Debt** category group.
- Create a separate **Bank Card Debt** category for each card carrying debt. Set each to _Rollover Overspending_ (click the category Balance and choose it). Negative credit card account balances are already subtracted from On Budget funds — without Rollover, those amounts would be subtracted twice.
- For each credit card account, enter a starting balance equal to the total amount owed, and categorize that starting balance to the matching debt category.
- Categorize any purchase you will not pay at the next statement to the debt category as well.

### Monthly Workflow With Manual Categories

#### Cards With Original Debt and No New Purchases {#debt-no-new}

- When the statement arrives, create the Interest & Fees transaction and categorize it to the debt category.
- [Reconcile](../../accounts/reconciliation.md) the account.
- Budget at least the statement minimum payment to the debt category. Cover any shortfall from another category if needed.
- Use _Make Transfer_ to move the budgeted amount from checking to the card, then send that payment to the bank.

#### Cards With New Purchases and Original Debt {#debt-with-new}

- During the month, categorize new purchases to funded budget categories when you can pay them in full with the [Within the Budget](./paying-in-full.md) strategy.
- When the statement arrives, enter Interest & Fees on the debt category, reconcile, then calculate the payment as:
  - New Purchases (minus returns) + Uncleared total (absolute value) + Budgeted amount on the debt category
  - Or the difference between the account balance and the debt category balance
- Transfer and pay at least the statement minimum.

:::warning

If the calculated payment is less than the statement minimum payment, you _must_ make the statement minimum. Add enough to the debt category Budgeted amount and cover it from another category if needed.

:::

### Examples (Legacy Manual Categories)

The screenshots below show the older manual category workflow.

At the beginning of August we budget for the expected Minimum Payments as part of our necessary expenses. After all of our expenses are accounted for, we have $202.29 leftover and we decide to add $200 extra to our Citibank Credit Card. We add $200 to our $90 expected Minimum Payment. The $2.29 we Hold for next Month.

![The August budget with the minimum payments budgeted in the Credit Card Debt group and 202.29 left to budget](/img/budgeting/credit-cards/carrying-debt-first-month-minimums@2x.webp)

![The August budget with 290.00 budgeted for Citi Card Debt and 2.29 left to budget](/img/budgeting/credit-cards/carrying-debt-first-month-extra@2x.webp)

<br />

During August we spend using the [Paying in Full - Within the Budget](./paying-in-full.md) strategy. We use the DEMO Credit Card for some of our purchases. We are not spending using the Citibank Card.

The Citibank Statement arrives. We need the following information from the summary:

**Citibank Account Summary**

- Previous Balance: $2,590.00
- Payments Received: $90.00
- New Purchases: $0.00
- Cash Advances: $0.00
- Fees Charged: $0.00
- Interest Charged: $64.00
- New Balance: $2564.00
- Minimum Payment Due: $90.00

Following [Cards with Debt and No New Purchases](#debt-no-new) we enter a transaction into the Citibank account for the Interest & Fees and categorize it to **Citi Card Debt**. We reconcile the account, agreeing with Citibank that our New Balance is $2564.00.

<img width="860" alt="The Citibank Credit Card account being reconciled, with the Interest & Fees transaction cleared and a cleared total of -2,564.00" src="/img/budgeting/credit-cards/carrying-debt-citibank-reconcile@2x.webp" />

<br />

Our **Budgeted** amount of 290.00 is larger than the Minimum Payment of $90.00, so we send Citibank $290.00 and use _Make Transfer_ to transfer that amount from the Checking account we used to pay the bill.

You may notice that the Citibank Balance matches the **Citi Card Debt** Balance. The Interest & Fees we added to the debt were canceled by our **Budgeted** amount that included them.

<img width="860" alt="The Citibank Credit Card register after the 290.00 payment, with the account balance of -2,274.00 highlighted" src="/img/budgeting/credit-cards/carrying-debt-citibank-first-payment@2x.webp" />
<br />
<img width="693" alt="The Credit Card Debt group in the August budget, with the Citi Card Debt balance of -2,274.00 highlighted" src="/img/budgeting/credit-cards/carrying-debt-first-month-debt-category@2x.webp" />

<br />

On the 1st of September we set our budget and start with our Minimum Payments of $90 for the Citibank card and $50 for the DEMO card. After we funded all of our necessary expenses we added an extra $200 payment for the DEMO card this month.

![The September budget with the minimum payments budgeted for both cards and 209.74 left to budget](/img/budgeting/credit-cards/carrying-debt-second-month-minimums@2x.webp)

![The September budget with 250.00 budgeted for DEMO Card Debt](/img/budgeting/credit-cards/carrying-debt-second-month-extra@2x.webp)

<br />

In September we receive our DEMO Card statement and we need the following from the account summary:

**DEMO Account Summary**

- Previous Balance: $1,235.50
- Payments Received: $50.00
- New Purchases: $846.11
- Cash Advances: $0.00
- Fees Charged: $0.00
- Interest Charged: $32.75
- New Balance: $2,064.36
- Minimum Payment Due: $50.00

We'll follow [Cards with New Purchases and Original Debt](#debt-with-new) above to calculate our payment.

First, we'll enter the Interest & Fees transaction of $32.75, categorize it to **DEMO Card Debt** and start to reconcile our account. When our cleared transactions match the statement New Balance, our DEMO account looks like this:

<img width="860" alt="The DEMO Credit Card account being reconciled, with a cleared total of -2,064.36 and an uncleared total of -126.60" src="/img/budgeting/credit-cards/carrying-debt-demo-reconcile@2x.webp" />

<br />

Our cleared new purchases add up to $846.11 and match our statement, so we're good to go! Before we complete the Reconciliation, let's calculate our payment for this month.

- We have added some extra to pay down our debt this month, so our **Budgeted** column of 250.00 on **DEMO Card Debt** is definitely greater than either the Minimum Payment or the Interest & Fees of $32.75.
- So, the numbers we need are:
  - New Purchases (statement): $846.11
  - Return credits (statement): $0.00
  - Uncleared total (Actual): $126.60 (Remember to use the absolute, positive, value)
  - Budgeted column (Actual): $250.00
- Our payment calculation is:
  <br /> New Purchases - Return credits + Uncleared total + Budgeted column, or
  <br /> 846.11 - 0.00 + 126.60 + 250.00 = 1222.71
  <br /> OR
  <br /> The difference between the Account Balance of -2190.96 and the Category Balance of -968.25 (2190.96 - 968.25 = 1222.71)
- We send DEMO Bank $1,222.71 and use _Make Transfer_ to transfer that amount from the Checking account we used to pay the bill. Our DEMO Account now looks like this:

<img width="860" alt="The DEMO Credit Card register with the 1,222.71 payment from Bank of America highlighted" src="/img/budgeting/credit-cards/carrying-debt-demo-payment@2x.webp" />

<br />

We complete the Reconciliation and we are done with this account!

For our Citibank card this month we'll pay the **Budgeted** expected Minimum Payment of $90.00.

<img width="860" alt="The Citibank Credit Card register with the 90.00 payment from Bank of America highlighted" src="/img/budgeting/credit-cards/carrying-debt-citibank-second-payment@2x.webp" />

<br />

We have reduced our original debt to DEMO Bank to $968.25 and Citibank to $2,247.00. You can notice that for this snapshot in time, our credit card balances match our outstanding debt in the Budget.

![The September budget, where the Citibank and DEMO card balances in the sidebar match the Citi Card Debt and DEMO Card Debt balances](/img/budgeting/credit-cards/carrying-debt-second-month-snapshot@2x.webp)

<br />

We'll continue to spend _Within the Budget_, choosing a category with a positive Balance for each expenditure.
