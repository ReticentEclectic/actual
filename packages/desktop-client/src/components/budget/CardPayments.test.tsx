import { generateAccount } from '@actual-app/core/mocks';
import { initServer } from '@actual-app/core/platform/client/connection';
import type { AccountEntity } from '@actual-app/core/types/models';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { accountQueries } from '#accounts';
import {
  configureTestAppStore,
  createTestQueryClient,
  TestProviders,
} from '#mocks';

import { CardPayments } from './CardPayments';
import { MonthsProvider } from './MonthsContext';

vi.mock(
  '@actual-app/core/platform/client/connection',
  () => import('#mocks/connection'),
);

let sheetValues: Record<string, number | null> = {};

vi.mock('#hooks/useSheetValue', () => ({
  useSheetValue: (binding: string | { name: string }) => {
    const name = typeof binding === 'string' ? binding : binding.name;
    return sheetValues[name] ?? 0;
  },
}));

function account(
  name: string,
  overrides: Partial<AccountEntity> = {},
): AccountEntity {
  return { ...generateAccount(name), id: name.toLowerCase(), ...overrides };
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

  it('shows the underfunded mark only when the card is Uncovered', async () => {
    sheetValues['card-debt-visa'] = 350000;
    sheetValues['card-reserved-visa'] = 8000;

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

  it('hides the mark when Uncovered is zero even if a minimum was stored', async () => {
    sheetValues['card-debt-visa'] = 0;
    sheetValues['card-reserved-visa'] = 4000;

    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })]);

    expect(await screen.findByTestId('card-payment-visa')).toBeInTheDocument();
    expect(
      screen.queryByTestId('card-underfunded-visa'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Short')).not.toBeInTheDocument();
  });

  it('shows Uncovered hover text with the uncovered gap and no assign action', async () => {
    sheetValues['card-debt-visa'] = 350000;
    sheetValues['card-reserved-visa'] = 8000;

    renderCards([account('Visa', { type: 'credit', debt_tracking: 1 })]);

    const tooltip = await hoverUnderfundedMark('visa');
    expect(tooltip).toHaveTextContent('Uncovered');
    expect(tooltip.textContent).toMatch(/3,?500/);
    expect(tooltip).toHaveTextContent(
      'Amount owed that Payment Available does not cover',
    );
    expect(tooltip).not.toHaveTextContent('Short');
    expect(tooltip).not.toHaveTextContent('Assign');
    expect(tooltip.querySelector('button')).toBeNull();
    expect(tooltip.querySelector('a')).toBeNull();
  });
});
