import { generateAccount } from '@actual-app/core/mocks';
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import type { AccountEntity } from '@actual-app/core/types/models';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { TestProviders } from '#mocks';
import { pushModal } from '#modals/modalsSlice';
import { liveQuery } from '#queries/liveQuery';
import type { LiveQuery } from '#queries/liveQuery';

import { TrackedCardPayButton } from './TrackedCardPayButton';

const { dispatch } = vi.hoisted(() => ({ dispatch: vi.fn() }));

vi.mock('#redux', async importOriginal => ({
  ...(await importOriginal()),
  useDispatch: () => dispatch,
}));

vi.mock('#queries/liveQuery', () => ({
  liveQuery: vi.fn(),
}));

vi.mock('@actual-app/core/platform/client/connection', () => ({
  send: vi.fn(),
}));

let sheetValues: Record<string, number | null> = {};
let accountBalances: Record<string, number> = {};
let cardMeta: Record<string, Record<string, unknown> | null> = {};

vi.mock('#hooks/useSheetValue', () => ({
  useSheetValue: (binding: string | { name: string }) => {
    const name = typeof binding === 'string' ? binding : binding.name;
    return sheetValues[name] ?? 0;
  },
}));

vi.mock('#hooks/useAccountBalances', () => ({
  useAccountBalances: (ids: string[]) =>
    Object.fromEntries(ids.map(id => [id, accountBalances[id] ?? 0])),
}));

function account(
  name: string,
  overrides: Partial<AccountEntity> = {},
): AccountEntity {
  return { ...generateAccount(name), id: name.toLowerCase(), ...overrides };
}

function renderCard(overrides: Partial<AccountEntity> = {}) {
  return render(
    <TestProviders>
      <TrackedCardPayButton
        account={account('Visa', {
          type: 'credit',
          debt_tracking: 1,
          ...overrides,
        })}
      />
    </TestProviders>,
  );
}

async function hoverPill(testId: string) {
  const user = userEvent.setup();
  const amount = screen.getByTestId(testId);
  const pill = amount.parentElement;
  expect(pill).not.toBeNull();
  await user.hover(pill!);
  return screen.findByRole('tooltip', {}, { timeout: 1000 });
}

describe('TrackedCardPayButton', () => {
  beforeEach(() => {
    dispatch.mockClear();
    vi.mocked(send).mockReset();
    sheetValues = {
      'card-reserved-visa': 4000,
      'card-debt-visa': 350000,
      'card-funded-remaining-visa': 4000,
      'card-planned-remaining-visa': 0,
    };
    accountBalances = { visa: -354000 };
    cardMeta = { visa: null };

    vi.mocked(liveQuery).mockImplementation((_query, { onData }) => {
      onData?.(cardMeta.visa ? [cardMeta.visa] : [], null);
      return { unsubscribe: vi.fn() } as unknown as LiveQuery<unknown>;
    });
  });

  it('shows Uncovered and Payment Available, and hides Funded and Planned when leftover Planned is 0', () => {
    renderCard();

    expect(screen.getByText('Uncovered')).toBeInTheDocument();
    expect(screen.getByText('Payment Available')).toBeInTheDocument();
    expect(screen.queryByText('Funded')).not.toBeInTheDocument();
    expect(screen.queryByText('Planned')).not.toBeInTheDocument();
    expect(screen.getByTestId('pay-tracked-card')).toBeInTheDocument();
    expect(
      screen.queryByTestId('pay-tracked-card-uncovered'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('pay-tracked-card-minimum'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Minimum payment')).not.toBeInTheDocument();
    expect(screen.getByTestId('card-payoff-plan')).toBeInTheDocument();
    expect(screen.queryByText('Budgeted')).not.toBeInTheDocument();
    expect(screen.queryByText('Paydown plan')).not.toBeInTheDocument();
  });

  it('shows Funded and Planned when leftover Planned is above 0', () => {
    sheetValues['card-planned-remaining-visa'] = 2500;
    sheetValues['card-reserved-visa'] = 6500;
    renderCard();

    expect(screen.getByText('Funded')).toBeInTheDocument();
    expect(screen.getByText('Planned')).toBeInTheDocument();
    expect(
      screen.getByTestId('card-funded-remaining-visa'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('card-planned-remaining-visa'),
    ).toBeInTheDocument();
  });

  it('explains Uncovered on hover', async () => {
    renderCard();

    const uncoveredHover = await hoverPill('card-uncovered-visa');
    expect(uncoveredHover).toHaveTextContent(
      'Amount owed that Payment Available does not cover',
    );
    expect(uncoveredHover).toHaveTextContent(
      'Credits and income already in the balance count',
    );
  });

  it('explains Payment Available on hover', async () => {
    renderCard();

    const availableHover = await hoverPill('card-reserved-to-pay-visa');
    expect(availableHover).toHaveTextContent(
      'Reserved to pay this card, Funded plus Planned',
    );
  });

  it('explains Funded on hover when leftover Planned is above 0', async () => {
    sheetValues['card-planned-remaining-visa'] = 2500;
    renderCard();

    const fundedHover = await hoverPill('card-funded-remaining-visa');
    expect(fundedHover).toHaveTextContent(
      'Leftover reserved money that came from funded category spend',
    );
  });

  it('explains Planned on hover when leftover Planned is above 0', async () => {
    sheetValues['card-planned-remaining-visa'] = 2500;
    renderCard();

    const plannedHover = await hoverPill('card-planned-remaining-visa');
    expect(plannedHover).toHaveTextContent(
      'Leftover extra principal assigned on the budget',
    );
  });

  it('hides the CTA when tracking is off', () => {
    render(
      <TestProviders>
        <TrackedCardPayButton
          account={account('Visa', { type: 'credit', debt_tracking: 0 })}
        />
      </TestProviders>,
    );

    expect(screen.queryByTestId('pay-tracked-card')).not.toBeInTheDocument();
    expect(screen.queryByText('Payment Available')).not.toBeInTheDocument();
    expect(screen.queryByText('Uncovered')).not.toBeInTheDocument();
    expect(screen.queryByTestId('card-payoff-plan')).not.toBeInTheDocument();
  });

  it('hides the CTA on a closed tracked card', () => {
    renderCard({ closed: 1 });

    expect(screen.queryByTestId('pay-tracked-card')).not.toBeInTheDocument();
  });

  it('opens the pay modal with Payment Available as the default amount', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(screen.getByTestId('pay-tracked-card'));

    expect(dispatch).toHaveBeenCalledWith(
      pushModal({
        modal: {
          name: 'pay-tracked-card',
          options: { accountId: 'visa', defaultAmount: 4000 },
        },
      }),
    );
  });

  it('defaults Pay to Uncovered when Payment Available is 0', async () => {
    const user = userEvent.setup();
    sheetValues['card-reserved-visa'] = 0;
    renderCard();

    await user.click(screen.getByTestId('pay-tracked-card'));

    expect(dispatch).toHaveBeenCalledWith(
      pushModal({
        modal: {
          name: 'pay-tracked-card',
          options: { accountId: 'visa', defaultAmount: 350000 },
        },
      }),
    );
  });

  it('offers Create payoff plan when Uncovered is above 0 and no plan exists', () => {
    renderCard();

    expect(screen.getByTestId('card-uncovered-prompt')).toHaveTextContent(
      'of this balance is not covered by Payment Available',
    );
    expect(screen.getByTestId('card-payoff-plan-edit')).toHaveTextContent(
      'Create payoff plan',
    );
    expect(screen.queryByText(/Assign/)).not.toBeInTheDocument();
  });

  it('opens the payoff plan editor with a typed month and month picker', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(screen.getByTestId('card-payoff-plan-edit'));
    expect(screen.getByTestId('card-payoff-month-input')).toBeInTheDocument();
    expect(screen.getByTestId('month-picker-trigger')).toBeInTheDocument();
    expect(
      screen.queryByText('Monthly extra (Planned target)'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Assign/)).not.toBeInTheDocument();
  });

  it('shows a visible error for a month that is not YYYY-MM', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(screen.getByTestId('card-payoff-plan-edit'));
    await user.type(screen.getByTestId('card-payoff-month-input'), 'June 2018');
    await user.click(screen.getByTestId('card-payoff-plan-save'));

    expect(
      screen.getByText('Enter a target month as YYYY-MM.'),
    ).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it('saves a target month without assigning Planned', async () => {
    const user = userEvent.setup();
    vi.mocked(send).mockResolvedValue(undefined);
    renderCard();

    await user.click(screen.getByTestId('card-payoff-plan-edit'));
    await user.type(screen.getByTestId('card-payoff-month-input'), '2027-12');
    await user.click(screen.getByTestId('card-payoff-plan-save'));

    expect(send).toHaveBeenCalledWith('account-card-set-paydown-plan', {
      accountId: 'visa',
      targetMonth: '2027-12',
    });
  });

  it('shows the computed monthly payment for a saved target month', () => {
    const currentMonth = monthUtils.currentMonth();
    const targetMonth = monthUtils.addMonths(currentMonth, 2);
    const [year, month] = targetMonth.split('-');
    cardMeta.visa = {
      id: 'visa',
      minimum_payment: 5000,
      minimum_payment_month: null,
      plan_monthly_extra: 4000,
      plan_target_month: Number(`${year}${month}`),
    };
    accountBalances.visa = -30000;
    renderCard();

    expect(screen.getByTestId('card-payoff-plan-payment')).toHaveTextContent(
      'Pay',
    );
    expect(screen.getByTestId('card-payoff-plan-payment').textContent).toMatch(
      /100/,
    );
    expect(screen.getByTestId('card-payoff-plan-edit')).toHaveTextContent(
      'Edit payoff plan',
    );
  });

  it('warns when the target month has passed and does not invent a payment', () => {
    const currentMonth = monthUtils.currentMonth();
    const pastMonth = monthUtils.addMonths(currentMonth, -1);
    const [year, month] = pastMonth.split('-');
    cardMeta.visa = {
      id: 'visa',
      minimum_payment: null,
      minimum_payment_month: null,
      plan_monthly_extra: null,
      plan_target_month: Number(`${year}${month}`),
    };
    renderCard();

    expect(screen.getByTestId('card-payoff-plan-past')).toHaveTextContent(
      'The target month has passed',
    );
    expect(
      screen.queryByTestId('card-payoff-plan-payment'),
    ).not.toBeInTheDocument();
  });

  it('does not show minimum UI even when a minimum was previously stored', () => {
    cardMeta.visa = {
      id: 'visa',
      minimum_payment: 500000,
      minimum_payment_month: 202612,
      plan_monthly_extra: null,
      plan_target_month: null,
    };
    renderCard();

    expect(screen.queryByText('Minimum payment')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('pay-tracked-card-minimum'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Short')).not.toBeInTheDocument();
  });
});
