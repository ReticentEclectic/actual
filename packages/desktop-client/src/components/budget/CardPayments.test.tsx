import { generateAccount } from '@actual-app/core/mocks';
import { initServer } from '@actual-app/core/platform/client/connection';
import type { Query } from '@actual-app/core/shared/query';
import type { AccountEntity } from '@actual-app/core/types/models';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { accountQueries } from '#accounts';
import {
  configureTestAppStore,
  createTestQueryClient,
  TestProviders,
} from '#mocks';
import { liveQuery } from '#queries/liveQuery';
import type { LiveQuery } from '#queries/liveQuery';

import { CardPayments } from './CardPayments';
import { MonthsProvider } from './MonthsContext';

vi.mock(
  '@actual-app/core/platform/client/connection',
  () => import('#mocks/connection'),
);

let sheetValues: Record<string, number | null> = {};
let cardMinimums: Record<string, number | null> = {};

vi.mock('#hooks/useSheetValue', () => ({
  useSheetValue: (binding: string | { name: string }) => {
    const name = typeof binding === 'string' ? binding : binding.name;
    return sheetValues[name] ?? 0;
  },
}));

vi.mock('#queries/liveQuery', () => ({
  liveQuery: vi.fn(),
}));

function account(
  name: string,
  overrides: Partial<AccountEntity> = {},
): AccountEntity {
  return { ...generateAccount(name), id: name.toLowerCase(), ...overrides };
}

function accountIdFromQuery(query: Query): string | undefined {
  const idFilter = query
    .serialize()
    .filterExpressions.find(expr => 'id' in expr);
  return typeof idFilter?.id === 'string' ? idFilter.id : undefined;
}

function renderCards(
  accounts: AccountEntity[],
  {
    onBudgetAction = vi.fn(),
    onEditMonth = vi.fn(),
    editingCell = null,
  }: {
    onBudgetAction?: (month: string, action: string, arg: unknown) => void;
    onEditMonth?: (id: string | null, month?: string) => void;
    editingCell?: { id: string; cell: string } | null;
  } = {},
) {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(accountQueries.list().queryKey, accounts);
  const store = configureTestAppStore({ queryClient });
  initServer({
    'accounts-get': async () => accounts,
  });

  render(
    <TestProviders queryClient={queryClient} store={store}>
      <MonthsProvider
        startMonth="2017-01"
        numMonths={1}
        monthBounds={{ start: '2017-01', end: '2017-01' }}
        type="envelope"
      >
        <CardPayments
          editingCell={editingCell}
          onEditMonth={onEditMonth}
          onBudgetAction={onBudgetAction}
        />
      </MonthsProvider>
    </TestProviders>,
  );

  return { onBudgetAction, onEditMonth };
}

async function hoverUnderfundedMark(accountId: string) {
  const user = userEvent.setup();
  const mark = await screen.findByTestId(`card-underfunded-${accountId}`);
  await user.hover(mark);
  return screen.findByRole('tooltip', {}, { timeout: 1000 });
}

describe('CardPayments', () => {
  beforeEach(() => {
    sheetValues = {
      'card-reserved-visa': 4000,
      'card-planned-visa': 2500,
      'card-debt-visa': 0,
      'card-group-reserved': 4000,
      'card-group-planned': 2500,
    };
    cardMinimums = {};

    vi.mocked(liveQuery).mockImplementation((query, { onData }) => {
      const accountId = accountIdFromQuery(query);
      if (accountId && accountId in cardMinimums) {
        onData?.(
          [
            {
              id: accountId,
              minimum_payment: cardMinimums[accountId],
              minimum_payment_month: null,
              plan_monthly_extra: null,
              plan_target_month: null,
            },
          ],
          null,
        );
      } else {
        onData?.([], null);
      }
      return { unsubscribe: vi.fn() } as unknown as LiveQuery<unknown>;
    });
  });

  it('shows reserved-to-pay for a tracked credit card', async () => {
    renderCards([
      account('Visa', { type: 'credit', debt_tracking: 1 }),
      account('Checking', { type: 'checking' }),
    ]);

    expect(await screen.findByTestId('card-payments')).toBeInTheDocument();
    expect(screen.getByTestId('card-payments-group')).toHaveTextContent(
      'Card payments',
    );
    expect(screen.getByText('Visa')).toBeInTheDocument();
    expect(screen.getByTestId('card-reserved-visa')).toBeInTheDocument();
    expect(screen.getByTestId('card-group-planned')).toBeInTheDocument();
    expect(screen.queryByText('Checking')).not.toBeInTheDocument();
  });

  it('shows an editable Planned input when the Budgeted cell is active', async () => {
    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })], {
      editingCell: { id: 'visa', cell: '2017-01' },
    });

    expect(
      await screen.findByTestId('card-planned-input-visa'),
    ).toBeInTheDocument();
  });

  it('hides the section when no card is tracked', () => {
    renderCards([
      account('Visa', { type: 'credit', debt_tracking: 0 }),
      account('Checking', { type: 'checking' }),
    ]);

    expect(screen.queryByTestId('card-payments')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('card-underfunded-visa'),
    ).not.toBeInTheDocument();
  });

  it('hides off-budget and closed cards even if the tracking flag is on', () => {
    renderCards([
      account('Store card', {
        type: 'credit',
        debt_tracking: 1,
        offbudget: 1,
      }),
      account('Old Visa', {
        type: 'credit',
        debt_tracking: 1,
        closed: 1,
      }),
    ]);

    expect(screen.queryByTestId('card-payments')).not.toBeInTheDocument();
  });

  it('shows the underfunded mark when the card is Uncovered only', async () => {
    sheetValues['card-debt-visa'] = 350000;
    sheetValues['card-reserved-visa'] = 8000;
    cardMinimums.visa = 2500;

    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })]);

    const mark = await screen.findByTestId('card-underfunded-visa');
    expect(mark).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Uncovered'),
    );
    expect(mark.getAttribute('aria-label')).not.toContain('Short');
    expect(screen.queryByText('Uncovered')).not.toBeInTheDocument();
    expect(screen.queryByText('Short')).not.toBeInTheDocument();
  });

  it('shows the underfunded mark when the card is Short only', async () => {
    sheetValues['card-debt-visa'] = 0;
    sheetValues['card-reserved-visa'] = 4000;
    cardMinimums.visa = 7500;

    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })]);

    const mark = await screen.findByTestId('card-underfunded-visa');
    expect(mark).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Short'),
    );
    expect(mark.getAttribute('aria-label')).not.toContain('Uncovered');
  });

  it('shows the underfunded mark when the card is Uncovered and Short', async () => {
    sheetValues['card-debt-visa'] = 350000;
    sheetValues['card-reserved-visa'] = 4000;
    cardMinimums.visa = 7500;

    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })]);

    const mark = await screen.findByTestId('card-underfunded-visa');
    expect(mark.getAttribute('aria-label')).toContain('Uncovered');
    expect(mark.getAttribute('aria-label')).toContain('Short');
  });

  it('hides the underfunded mark when the card is covered and meets the minimum', async () => {
    sheetValues['card-debt-visa'] = 0;
    sheetValues['card-reserved-visa'] = 8000;
    cardMinimums.visa = 2500;

    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })]);

    expect(await screen.findByTestId('card-payment-visa')).toBeInTheDocument();
    expect(
      screen.queryByTestId('card-underfunded-visa'),
    ).not.toBeInTheDocument();
  });

  it('shows Uncovered hover text with the uncovered gap', async () => {
    sheetValues['card-debt-visa'] = 350000;
    sheetValues['card-reserved-visa'] = 8000;
    cardMinimums.visa = 2500;

    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })]);

    const tooltip = await hoverUnderfundedMark('visa');
    expect(tooltip).toHaveTextContent('Uncovered');
    expect(tooltip.textContent).toMatch(/3,?500/);
    expect(tooltip).not.toHaveTextContent('Short');
  });

  it('shows Short hover text with the amount still needed for the minimum', async () => {
    sheetValues['card-debt-visa'] = 0;
    sheetValues['card-reserved-visa'] = 4000;
    cardMinimums.visa = 7500;

    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })]);

    const tooltip = await hoverUnderfundedMark('visa');
    expect(tooltip).toHaveTextContent('Short');
    expect(tooltip.textContent).toMatch(/35/);
    expect(tooltip).not.toHaveTextContent('Uncovered');
  });

  it('shows both states and amounts in the hover when Uncovered and Short', async () => {
    sheetValues['card-debt-visa'] = 350000;
    sheetValues['card-reserved-visa'] = 4000;
    cardMinimums.visa = 7500;

    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })]);

    const tooltip = await hoverUnderfundedMark('visa');
    expect(tooltip).toHaveTextContent('Uncovered');
    expect(tooltip).toHaveTextContent('Short');
    expect(tooltip.textContent).toMatch(/3,?500/);
    expect(tooltip.textContent).toMatch(/35/);
  });
});
