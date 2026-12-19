import { generateAccount } from '@actual-app/core/mocks';
import { initServer } from '@actual-app/core/platform/client/connection';
import type { AccountEntity } from '@actual-app/core/types/models';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { accountQueries } from '#accounts';
import {
  configureTestAppStore,
  createTestQueryClient,
  TestProviders,
} from '#mocks';

import { PayTrackedCardModal } from './PayTrackedCardModal';

const { payCard } = vi.hoisted(() => ({ payCard: vi.fn() }));

vi.mock(
  '@actual-app/core/platform/client/connection',
  () => import('#mocks/connection'),
);
vi.mock('#accounts', async importOriginal => ({
  ...(await importOriginal()),
  usePayTrackedCardMutation: () => ({ mutate: payCard, isPending: false }),
}));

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

function renderPay(
  accounts: AccountEntity[],
  accountId: string,
  defaultAmount?: number,
) {
  initServer({
    'accounts-get': async () => accounts,
  });

  const queryClient = createTestQueryClient();
  queryClient.setQueryData(accountQueries.list().queryKey, accounts);
  const store = configureTestAppStore({ queryClient });

  render(
    <TestProviders queryClient={queryClient} store={store}>
      <PayTrackedCardModal
        accountId={accountId}
        defaultAmount={defaultAmount}
      />
    </TestProviders>,
  );
}

describe('PayTrackedCardModal', () => {
  beforeEach(() => {
    payCard.mockClear();
    sheetValues = { 'card-reserved-visa': 4000, 'card-debt-visa': 0 };
  });

  it('pays reserved money from the default checking account', async () => {
    const user = userEvent.setup();
    const visa = account('Visa', { type: 'credit', debt_tracking: 1 });
    const checking = account('Checking', { type: 'checking' });
    renderPay([visa, checking], visa.id);

    expect(
      await screen.findByText(/Payments spend reserved money first/),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('pay-tracked-card-available'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('pay-tracked-card-payoff')).toBeInTheDocument();
    expect(screen.queryByText('Minimum')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Pay$/ }));

    await waitFor(() =>
      expect(payCard).toHaveBeenCalledWith({
        accountId: 'visa',
        fromAccountId: 'checking',
        amount: 4000,
      }),
    );
  });

  it('does not submit when reserved and uncovered are both zero', async () => {
    sheetValues = { 'card-reserved-visa': 0, 'card-debt-visa': 0 };
    const visa = account('Visa', { type: 'credit', debt_tracking: 1 });
    const checking = account('Checking', { type: 'checking' });
    renderPay([visa, checking], visa.id);

    expect(await screen.findByRole('button', { name: /^Pay$/ })).toBeDisabled();
    expect(payCard).not.toHaveBeenCalled();
  });

  it('pays uncovered when reserved is zero', async () => {
    const user = userEvent.setup();
    sheetValues = { 'card-reserved-visa': 0, 'card-debt-visa': 5000 };
    const visa = account('Visa', { type: 'credit', debt_tracking: 1 });
    const checking = account('Checking', { type: 'checking' });
    renderPay([visa, checking], visa.id);

    await user.click(await screen.findByRole('button', { name: /^Pay$/ }));

    await waitFor(() =>
      expect(payCard).toHaveBeenCalledWith({
        accountId: 'visa',
        fromAccountId: 'checking',
        amount: 5000,
      }),
    );
  });

  it('fills Available and Pay off shortcuts and keeps the amount editable', async () => {
    const user = userEvent.setup();
    sheetValues = { 'card-reserved-visa': 4000, 'card-debt-visa': 350000 };
    const visa = account('Visa', { type: 'credit', debt_tracking: 1 });
    const checking = account('Checking', { type: 'checking' });
    renderPay([visa, checking], visa.id, 4000);

    await user.click(await screen.findByTestId('pay-tracked-card-payoff'));
    await user.click(screen.getByRole('button', { name: /^Pay$/ }));

    await waitFor(() =>
      expect(payCard).toHaveBeenCalledWith({
        accountId: 'visa',
        fromAccountId: 'checking',
        amount: 354000,
      }),
    );
  });

  it('uses the Available shortcut for reserved money', async () => {
    const user = userEvent.setup();
    sheetValues = { 'card-reserved-visa': 4000, 'card-debt-visa': 350000 };
    const visa = account('Visa', { type: 'credit', debt_tracking: 1 });
    const checking = account('Checking', { type: 'checking' });
    renderPay([visa, checking], visa.id, 354000);

    await user.click(await screen.findByTestId('pay-tracked-card-available'));
    await user.click(screen.getByRole('button', { name: /^Pay$/ }));

    await waitFor(() =>
      expect(payCard).toHaveBeenCalledWith({
        accountId: 'visa',
        fromAccountId: 'checking',
        amount: 4000,
      }),
    );
  });
});
