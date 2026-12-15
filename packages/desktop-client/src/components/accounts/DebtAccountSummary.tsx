import { useCallback, useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type {
  AccountEntity,
  DebtAccountMetaEntity,
  DebtHistoryEntity,
} from '@actual-app/core/types/models';

import { FinancialText } from '#components/FinancialText';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { AmountInput } from '#components/util/AmountInput';
import { useFormat } from '#hooks/useFormat';
import { SheetNameProvider } from '#hooks/useSheetName';
import { useSheetValue } from '#hooks/useSheetValue';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { pushModal } from '#modals/modalsSlice';
import { liveQuery } from '#queries/liveQuery';
import { useDispatch } from '#redux';
import type { Binding } from '#spreadsheet';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

type BudgetSheet = 'envelope-budget' | 'tracking-budget';

type DebtAccountSummaryProps = {
  account: AccountEntity;
  compact?: boolean;
};

function formatHistoryMonth(month: number): string {
  const yyyy = Math.floor(month / 100);
  const mm = String(month % 100).padStart(2, '0');
  return monthUtils.format(`${yyyy}-${mm}`, 'MMM yyyy');
}

function dbMonthToString(month: number | null | undefined): string {
  if (month == null) {
    return '';
  }
  const yyyy = Math.floor(month / 100);
  const mm = String(month % 100).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

function DebtAccountSummaryInner({
  account,
  compact = false,
}: DebtAccountSummaryProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const dispatch = useDispatch();
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');
  const currentMonth = monthUtils.currentMonth();

  const [meta, setMeta] = useState<DebtAccountMetaEntity | null>(null);
  const [history, setHistory] = useState<DebtHistoryEntity[]>([]);
  const [editingMinimum, setEditingMinimum] = useState(false);
  const [editingPlan, setEditingPlan] = useState(false);
  const [planExtraDraft, setPlanExtraDraft] = useState(0);
  const [planTargetDraft, setPlanTargetDraft] = useState('');

  const budgetedBinding: Binding<BudgetSheet, 'debt-budget'> =
    budgetType === 'tracking'
      ? trackingBudget.debtBudgeted(account.id)
      : envelopeBudget.debtBudgeted(account.id);
  const fundedBinding: Binding<BudgetSheet, 'debt-funded'> =
    budgetType === 'tracking'
      ? trackingBudget.debtFunded(account.id)
      : envelopeBudget.debtFunded(account.id);
  const spentBinding: Binding<BudgetSheet, 'debt-sum-amount'> =
    budgetType === 'tracking'
      ? trackingBudget.debtSumAmount(account.id)
      : envelopeBudget.debtSumAmount(account.id);
  const paymentAvailableBinding: Binding<
    BudgetSheet,
    'debt-payment-available'
  > =
    budgetType === 'tracking'
      ? trackingBudget.debtPaymentAvailable(account.id)
      : envelopeBudget.debtPaymentAvailable(account.id);

  const budgeted =
    useSheetValue<BudgetSheet, 'debt-budget'>(budgetedBinding) ?? 0;
  const funded = useSheetValue<BudgetSheet, 'debt-funded'>(fundedBinding) ?? 0;
  const spentExpenseSign =
    useSheetValue<BudgetSheet, 'debt-sum-amount'>(spentBinding) ?? 0;
  const paymentAvailable =
    useSheetValue<BudgetSheet, 'debt-payment-available'>(
      paymentAvailableBinding,
    ) ?? 0;
  const payments = Math.max(0, -spentExpenseSign);
  const fundedRemaining = Math.max(0, funded - payments);
  const plannedRemaining = Math.max(0, budgeted - Math.max(0, payments - funded));
  // Extra beyond Funded + Planned payment Available (Funded first).
  const extraPaid = Math.max(0, payments - funded - budgeted);

  useEffect(() => {
    const metaQuery = q('debt_account_meta')
      .filter({ id: account.id, tombstone: false })
      .select('*');
    const historyQuery = q('debt_history')
      .filter({ account: account.id })
      .select('*');

    const metaLive = liveQuery<DebtAccountMetaEntity>(metaQuery, {
      onData: data => {
        setMeta(data[0] ?? null);
      },
    });
    const historyLive = liveQuery<DebtHistoryEntity>(historyQuery, {
      onData: data => {
        setHistory([...data].sort((a, b) => a.month - b.month));
      },
    });

    return () => {
      metaLive.unsubscribe();
      historyLive.unsubscribe();
    };
  }, [account.id]);

  const onSaveMinimum = useCallback(
    async (amount: number) => {
      await send('debt/set-minimum', {
        accountId: account.id,
        minimumPayment: amount,
        month: currentMonth,
      });
      setEditingMinimum(false);
    },
    [account.id, currentMonth],
  );

  const onOpenPlanEditor = () => {
    setPlanExtraDraft(meta?.plan_monthly_extra ?? 0);
    setPlanTargetDraft(dbMonthToString(meta?.plan_target_month));
    setEditingPlan(true);
  };

  const onSavePlan = useCallback(async () => {
    const target =
      planTargetDraft.trim() === ''
        ? null
        : /^\d{4}-\d{2}$/.test(planTargetDraft.trim())
          ? planTargetDraft.trim()
          : null;
    await send('debt/set-paydown-plan', {
      accountId: account.id,
      monthlyExtra: planExtraDraft > 0 ? planExtraDraft : null,
      targetMonth: target,
    });
    setEditingPlan(false);
  }, [account.id, planExtraDraft, planTargetDraft]);

  const onClearPlan = useCallback(async () => {
    await send('debt/set-paydown-plan', {
      accountId: account.id,
      monthlyExtra: null,
      targetMonth: null,
    });
    setEditingPlan(false);
  }, [account.id]);

  const openPayModal = (defaultAmount: number) => {
    dispatch(
      pushModal({
        modal: {
          name: 'debt-payment',
          options: {
            accountId: account.id,
            accountName: account.name,
            defaultAmount: Math.max(0, defaultAmount),
          },
        },
      }),
    );
  };

  const unfundedDebt = account.tracked_debt ?? 0;
  const minimumPayment = meta?.minimum_payment ?? null;
  const recentHistory = history.slice(-6).reverse();
  const hasPlan =
    (meta?.plan_monthly_extra ?? 0) > 0 || meta?.plan_target_month != null;
  const suggestedPayAmount =
    paymentAvailable > 0
      ? paymentAvailable
      : (minimumPayment ?? Math.max(unfundedDebt, 0));

  return (
    <View
      data-testid="debt-account-summary"
      style={{
        marginTop: compact ? 8 : 4,
        padding: compact ? '8px 12px' : '10px 12px',
        borderRadius: 6,
        backgroundColor: theme.pillBackground,
        gap: 8,
        maxWidth: compact ? '100%' : 560,
        width: '100%',
      }}
    >
      <Text
        style={{
          fontWeight: 600,
          color: theme.pageText,
          fontSize: compact ? 13 : 14,
        }}
      >
        <Trans>Debt tracking</Trans>
      </Text>

      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: compact ? 10 : 16,
        }}
      >
        <DebtStat
          label={t('Unfunded debt')}
          value={unfundedDebt}
          format={format}
        />
        <DebtStat
          label={t('Payment Available')}
          value={paymentAvailable}
          format={format}
        />
        <DebtStat
          label={t('Funded')}
          value={fundedRemaining}
          format={format}
        />
        <DebtStat
          label={t('Planned')}
          value={plannedRemaining}
          format={format}
        />
        <View style={{ gap: 2, minWidth: 120 }}>
          <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
            <Trans>Minimum payment</Trans>
          </Text>
          {editingMinimum ? (
            <View data-testid="debt-minimum-input">
              <AmountInput
                value={minimumPayment ?? 0}
                onUpdate={value => {
                  void onSaveMinimum(value);
                }}
                onEnter={(_e, amount) => {
                  if (amount != null) {
                    void onSaveMinimum(amount);
                  }
                }}
                focused
                style={{ width: 120 }}
              />
            </View>
          ) : (
            <Button
              variant="bare"
              onPress={() => setEditingMinimum(true)}
              style={{
                justifyContent: 'flex-start',
                padding: '2px 4px',
                marginLeft: -4,
              }}
              aria-label={t('Edit minimum payment')}
            >
              <PrivacyFilter>
                <FinancialText style={{ fontWeight: 600, ...styles.tnum }}>
                  {minimumPayment == null
                    ? t('Set…')
                    : format(minimumPayment, 'financial')}
                </FinancialText>
              </PrivacyFilter>
            </Button>
          )}
        </View>
        <DebtStat
          label={t('Extra paid this cycle')}
          value={extraPaid}
          format={format}
        />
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
          onPress={() => openPayModal(suggestedPayAmount)}
          data-testid="debt-pay-available"
        >
          <Trans>Pay Available</Trans>
        </Button>
        {minimumPayment != null && minimumPayment > 0 && (
          <Button
            variant="normal"
            onPress={() => openPayModal(minimumPayment)}
            data-testid="debt-pay-minimum"
          >
            <Trans>Pay minimum</Trans>
          </Button>
        )}
        <Button
          variant="bare"
          onPress={() => openPayModal(suggestedPayAmount)}
          data-testid="debt-pay-custom"
        >
          <Trans>Pay…</Trans>
        </Button>
      </View>

      <View style={{ gap: 6 }} data-testid="debt-paydown-plan">
        <Text style={{ fontWeight: 600, fontSize: 13 }}>
          <Trans>Paydown plan</Trans>
        </Text>
        {editingPlan ? (
          <View style={{ gap: 8 }}>
            <View style={{ gap: 2 }}>
              <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
                <Trans>Monthly extra (Planned target)</Trans>
              </Text>
              <AmountInput
                value={planExtraDraft}
                onUpdate={setPlanExtraDraft}
                style={{ width: 140 }}
              />
            </View>
            <View style={{ gap: 2 }}>
              <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
                <Trans>Target month (YYYY-MM)</Trans>
              </Text>
              <input
                value={planTargetDraft}
                onChange={e => setPlanTargetDraft(e.target.value)}
                placeholder="2027-12"
                aria-label={t('Target payoff month')}
                style={{
                  width: 140,
                  padding: '4px 8px',
                  borderRadius: 4,
                  border: `1px solid ${theme.formInputBorder}`,
                  backgroundColor: theme.formInputBackground,
                  color: theme.formInputText,
                }}
              />
            </View>
            <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
              <Trans>
                Assign Planned dollars on the budget Card payments rows — not
                here.
              </Trans>
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button
                variant="primary"
                onPress={() => {
                  void onSavePlan();
                }}
              >
                <Trans>Save plan</Trans>
              </Button>
              <Button variant="bare" onPress={() => setEditingPlan(false)}>
                <Trans>Cancel</Trans>
              </Button>
              {hasPlan && (
                <Button
                  variant="bare"
                  onPress={() => {
                    void onClearPlan();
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
            {hasPlan ? (
              <>
                <Text style={{ ...styles.smallText, color: theme.pageText }}>
                  {t('Extra {{amount}}/mo', {
                    amount: format(meta?.plan_monthly_extra ?? 0, 'financial'),
                  })}
                </Text>
                {meta?.plan_target_month != null && (
                  <Text style={{ ...styles.smallText, color: theme.pageText }}>
                    {t('Target {{month}}', {
                      month: formatHistoryMonth(meta.plan_target_month),
                    })}
                  </Text>
                )}
              </>
            ) : (
              <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
                <Trans>No paydown plan yet</Trans>
              </Text>
            )}
            <Button variant="bare" onPress={onOpenPlanEditor}>
              {hasPlan ? t('Edit plan') : t('Create plan')}
            </Button>
          </View>
        )}
      </View>

      {recentHistory.length > 0 && (
        <View style={{ gap: 4 }} data-testid="debt-history-list">
          <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
            <Trans>Recent debt history</Trans>
          </Text>
          <View style={{ gap: 2 }}>
            {recentHistory.map(row => (
              <View
                key={row.id}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  gap: 16,
                }}
              >
                <Text style={{ ...styles.smallText, color: theme.pageText }}>
                  {formatHistoryMonth(row.month)}
                </Text>
                <PrivacyFilter>
                  <FinancialText
                    style={{
                      ...styles.smallText,
                      ...styles.tnum,
                      fontWeight: 600,
                    }}
                  >
                    {format(row.amount, 'financial')}
                  </FinancialText>
                </PrivacyFilter>
              </View>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

function DebtStat({
  label,
  value,
  format,
}: {
  label: string;
  value: number;
  format: ReturnType<typeof useFormat>;
}) {
  return (
    <View style={{ gap: 2, minWidth: 110 }}>
      <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
        {label}
      </Text>
      <PrivacyFilter>
        <FinancialText style={{ fontWeight: 600, ...styles.tnum }}>
          {format(value, 'financial')}
        </FinancialText>
      </PrivacyFilter>
    </View>
  );
}

export function DebtAccountSummary(props: DebtAccountSummaryProps) {
  if (!props.account.debt_tracking || props.account.offbudget) {
    return null;
  }

  const month = monthUtils.currentMonth();

  return (
    <SheetNameProvider name={monthUtils.sheetForMonth(month)}>
      <DebtAccountSummaryInner {...props} />
    </SheetNameProvider>
  );
}
