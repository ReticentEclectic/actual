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
import { liveQuery } from '#queries/liveQuery';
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

function DebtAccountSummaryInner({
  account,
  compact = false,
}: DebtAccountSummaryProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');
  const currentMonth = monthUtils.currentMonth();

  const [meta, setMeta] = useState<DebtAccountMetaEntity | null>(null);
  const [history, setHistory] = useState<DebtHistoryEntity[]>([]);
  const [editingMinimum, setEditingMinimum] = useState(false);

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

  const unfundedDebt = account.tracked_debt ?? 0;
  const minimumPayment = meta?.minimum_payment ?? null;
  const recentHistory = history.slice(-6).reverse();

  return (
    <View
      data-testid="debt-account-summary"
      style={{
        marginTop: compact ? 8 : 4,
        padding: compact ? '8px 12px' : '10px 12px',
        borderRadius: 6,
        backgroundColor: theme.pillBackground,
        gap: 8,
        maxWidth: compact ? '100%' : 520,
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
        <DebtStat label={t('Funded')} value={funded} format={format} />
        <DebtStat label={t('Planned')} value={budgeted} format={format} />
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
