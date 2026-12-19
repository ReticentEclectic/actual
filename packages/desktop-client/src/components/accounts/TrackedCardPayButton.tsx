import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { FormError } from '@actual-app/components/form-error';
import { Input } from '@actual-app/components/input';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { Tooltip } from '@actual-app/components/tooltip';
import { View } from '@actual-app/components/view';
import { send } from '@actual-app/core/platform/client/connection';
import { isCreditCardTrackingEnabled } from '@actual-app/core/shared/account-tracking';
import {
  amountOwedFromBalance,
  computePayoffPlan,
  dbMonthToYearMonth,
} from '@actual-app/core/shared/card-payoff-plan';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type {
  AccountEntity,
  CardAccountMetaEntity,
} from '@actual-app/core/types/models';

import { FinancialText } from '#components/FinancialText';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { CellValue, CellValueText } from '#components/spreadsheet/CellValue';
import { MonthInput } from '#components/util/MonthInput';
import { useAccountBalances } from '#hooks/useAccountBalances';
import { useFormat } from '#hooks/useFormat';
import { SheetNameProvider } from '#hooks/useSheetName';
import { useSheetValue } from '#hooks/useSheetValue';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { pushModal } from '#modals/modalsSlice';
import { liveQuery } from '#queries/liveQuery';
import { useDispatch } from '#redux';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

function cardBindings(budgetType: string | undefined) {
  return budgetType === 'tracking' ? trackingBudget : envelopeBudget;
}

function formatHistoryMonth(month: string): string {
  return monthUtils.format(month, 'MMM yyyy');
}

function MoneyPill({
  label,
  binding,
  testId,
  hover,
  emphasizeDebt = false,
}: {
  label: ReactNode;
  binding: string;
  testId: string;
  hover: ReactNode;
  emphasizeDebt?: boolean;
}) {
  return (
    <Tooltip
      content={<Text>{hover}</Text>}
      placement="bottom start"
      style={{ ...styles.tooltip, lineHeight: 1.5, padding: '6px 10px' }}
    >
      <Text
        style={{
          borderRadius: 4,
          padding: '4px 6px',
          color: theme.pillText,
          backgroundColor: theme.pillBackground,
        }}
      >
        {label}{' '}
        <CellValue<'envelope-budget' | 'tracking-budget', 'card-reserved'>
          binding={binding as 'card-reserved'}
          type="financial"
        >
          {props => (
            <CellValueText
              {...props}
              data-testid={testId}
              style={{
                fontWeight: 600,
                color:
                  emphasizeDebt &&
                  typeof props.value === 'number' &&
                  props.value > 0
                    ? theme.errorText
                    : undefined,
              }}
            />
          )}
        </CellValue>
      </Text>
    </Tooltip>
  );
}

function TrackedCardPayButtonInner({ account }: { account: AccountEntity }) {
  const { t } = useTranslation();
  const format = useFormat();
  const dispatch = useDispatch();
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);
  const currentMonth = monthUtils.currentMonth();

  const reserved =
    useSheetValue<'envelope-budget' | 'tracking-budget', 'card-reserved'>(
      bindings.cardReserved(account.id),
    ) ?? 0;
  const uncovered =
    useSheetValue<'envelope-budget' | 'tracking-budget', 'card-debt'>(
      bindings.cardDebt(account.id),
    ) ?? 0;
  const plannedRemaining =
    useSheetValue<
      'envelope-budget' | 'tracking-budget',
      'card-planned-remaining'
    >(bindings.cardPlannedRemaining(account.id)) ?? 0;
  const balances = useAccountBalances([account.id]);
  const amountOwed = amountOwedFromBalance(balances[account.id] ?? 0);

  const [meta, setMeta] = useState<CardAccountMetaEntity | null>(null);
  const [editingPlan, setEditingPlan] = useState(false);
  const [planTargetDraft, setPlanTargetDraft] = useState('');
  const [planMonthError, setPlanMonthError] = useState(false);

  useEffect(() => {
    const metaQuery = q('card_account_meta')
      .filter({ id: account.id, tombstone: false })
      .select('*');
    const metaLive = liveQuery<CardAccountMetaEntity>(metaQuery, {
      onData: data => {
        setMeta(data[0] ?? null);
      },
    });
    return () => {
      metaLive.unsubscribe();
    };
  }, [account.id]);

  const targetMonth =
    meta?.plan_target_month != null
      ? dbMonthToYearMonth(meta.plan_target_month)
      : null;
  const hasPlan = targetMonth != null;
  const payoff = hasPlan
    ? computePayoffPlan({
        amountOwed,
        targetMonth,
        currentMonth,
      })
    : null;
  const canPay = reserved + uncovered > 0;
  const showSplit = plannedRemaining > 0;

  const openPayModal = () => {
    dispatch(
      pushModal({
        modal: {
          name: 'pay-tracked-card',
          options: {
            accountId: account.id,
            defaultAmount: reserved > 0 ? reserved : uncovered,
          },
        },
      }),
    );
  };

  const savePlan = () => {
    const trimmed = planTargetDraft.trim();
    if (!monthUtils.isValidYearMonth(trimmed)) {
      setPlanMonthError(true);
      return;
    }
    void send('account-card-set-paydown-plan', {
      accountId: account.id,
      targetMonth: trimmed,
    });
    setPlanMonthError(false);
    setEditingPlan(false);
  };

  return (
    <View
      data-testid="tracked-card-account-summary"
      style={{
        gap: 8,
        paddingTop: 4,
        maxWidth: 640,
        width: '100%',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <MoneyPill
          label={<Trans>Uncovered</Trans>}
          binding={bindings.cardDebt(account.id)}
          testId={`card-uncovered-${account.id}`}
          emphasizeDebt
          hover={
            <Trans>
              Amount owed that Payment Available does not cover. Credits and
              income already in the balance count.
            </Trans>
          }
        />
        <MoneyPill
          label={<Trans>Payment Available</Trans>}
          binding={bindings.cardReserved(account.id)}
          testId={`card-reserved-to-pay-${account.id}`}
          hover={<Trans>Reserved to pay this card, Funded plus Planned.</Trans>}
        />
        {showSplit && (
          <>
            <MoneyPill
              label={<Trans>Funded</Trans>}
              binding={bindings.cardFundedRemaining(account.id)}
              testId={`card-funded-remaining-${account.id}`}
              hover={
                <Trans>
                  Leftover reserved money that came from funded category spend.
                </Trans>
              }
            />
            <MoneyPill
              label={<Trans>Planned</Trans>}
              binding={bindings.cardPlannedRemaining(account.id)}
              testId={`card-planned-remaining-${account.id}`}
              hover={
                <Trans>Leftover extra principal assigned on the budget.</Trans>
              }
            />
          </>
        )}
      </View>

      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'center',
        }}
      >
        <Button
          variant="primary"
          data-testid="pay-tracked-card"
          aria-label={t('Pay card')}
          isDisabled={!canPay}
          onPress={openPayModal}
        >
          <Trans>Pay</Trans>
        </Button>
      </View>

      <View style={{ gap: 6 }} data-testid="card-payoff-plan">
        <Text style={{ fontWeight: 600, fontSize: 13 }}>
          <Trans>Payoff plan</Trans>
        </Text>
        {editingPlan ? (
          <View style={{ gap: 8 }}>
            <View style={{ gap: 2 }}>
              <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
                <Trans>Target month (YYYY-MM)</Trans>
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <Input
                  value={planTargetDraft}
                  onChangeValue={value => {
                    setPlanTargetDraft(value);
                    setPlanMonthError(false);
                  }}
                  placeholder="2027-12"
                  aria-label={t('Target payoff month')}
                  data-testid="card-payoff-month-input"
                  style={{ width: 140 }}
                />
                <MonthInput
                  id="card-payoff-month-picker"
                  value={
                    monthUtils.isValidYearMonth(planTargetDraft.trim())
                      ? planTargetDraft.trim()
                      : ''
                  }
                  onChange={month => {
                    setPlanTargetDraft(month);
                    setPlanMonthError(false);
                  }}
                />
              </View>
              {planMonthError && (
                <FormError>
                  <Trans>Enter a target month as YYYY-MM.</Trans>
                </FormError>
              )}
            </View>
            <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
              <Trans>
                Planned is set on the budget Card payments rows. This plan does
                not move money.
              </Trans>
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button
                variant="primary"
                data-testid="card-payoff-plan-save"
                onPress={savePlan}
              >
                <Trans>Save plan</Trans>
              </Button>
              <Button
                variant="bare"
                onPress={() => {
                  setEditingPlan(false);
                  setPlanMonthError(false);
                }}
              >
                <Trans>Cancel</Trans>
              </Button>
              {hasPlan && (
                <Button
                  variant="bare"
                  onPress={() => {
                    void send('account-card-set-paydown-plan', {
                      accountId: account.id,
                      targetMonth: null,
                    });
                    setEditingPlan(false);
                    setPlanMonthError(false);
                  }}
                >
                  <Trans>Clear</Trans>
                </Button>
              )}
            </View>
          </View>
        ) : (
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 12,
              alignItems: 'center',
            }}
          >
            {hasPlan && payoff?.status === 'past' ? (
              <Text
                style={{ ...styles.smallText, color: theme.warningText }}
                data-testid="card-payoff-plan-past"
              >
                <Trans>
                  The target month has passed. Choose a later month.
                </Trans>
              </Text>
            ) : hasPlan && payoff?.status === 'ready' ? (
              <Text
                style={{ ...styles.smallText, color: theme.pageText }}
                data-testid="card-payoff-plan-payment"
              >
                {t('Pay {{amount}} this month to pay off by {{month}}.', {
                  amount: format(payoff.monthlyPayment, 'financial'),
                  month: formatHistoryMonth(payoff.targetMonth),
                })}
              </Text>
            ) : uncovered > 0 ? (
              <Text
                style={{ ...styles.smallText, color: theme.pageText }}
                data-testid="card-uncovered-prompt"
              >
                <PrivacyFilter>
                  <FinancialText>
                    {t(
                      '{{amount}} of this balance is not covered by Payment Available.',
                      { amount: format(uncovered, 'financial') },
                    )}
                  </FinancialText>
                </PrivacyFilter>
              </Text>
            ) : (
              <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
                <Trans>No payoff plan yet</Trans>
              </Text>
            )}
            <Button
              variant="bare"
              data-testid="card-payoff-plan-edit"
              onPress={() => {
                setPlanTargetDraft(targetMonth ?? '');
                setPlanMonthError(false);
                setEditingPlan(true);
              }}
            >
              {hasPlan ? (
                <Trans>Edit payoff plan</Trans>
              ) : (
                <Trans>Create payoff plan</Trans>
              )}
            </Button>
          </View>
        )}
      </View>
    </View>
  );
}

export function TrackedCardPayButton({ account }: { account: AccountEntity }) {
  if (!isCreditCardTrackingEnabled(account) || account.closed) {
    return null;
  }

  return (
    <SheetNameProvider
      name={monthUtils.sheetForMonth(monthUtils.currentMonth())}
    >
      <TrackedCardPayButtonInner account={account} />
    </SheetNameProvider>
  );
}
