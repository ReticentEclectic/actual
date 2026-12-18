import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import { send } from '@actual-app/core/platform/client/connection';
import { isCreditCardTrackingEnabled } from '@actual-app/core/shared/account-tracking';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type {
  AccountEntity,
  CardAccountMetaEntity,
} from '@actual-app/core/types/models';

import { FinancialText } from '#components/FinancialText';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { CellValue, CellValueText } from '#components/spreadsheet/CellValue';
import { AmountInput } from '#components/util/AmountInput';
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

function dbMonthToString(month: number | null | undefined): string {
  if (month == null) {
    return '';
  }
  const yyyy = Math.floor(month / 100);
  const mm = String(month % 100).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

function formatHistoryMonth(month: number): string {
  const yyyy = Math.floor(month / 100);
  const mm = String(month % 100).padStart(2, '0');
  return monthUtils.format(`${yyyy}-${mm}`, 'MMM yyyy');
}

function MoneyPill({
  label,
  binding,
  testId,
  emphasizeDebt = false,
}: {
  label: ReactNode;
  binding: string;
  testId: string;
  emphasizeDebt?: boolean;
}) {
  return (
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

  const [meta, setMeta] = useState<CardAccountMetaEntity | null>(null);
  const [editingMinimum, setEditingMinimum] = useState(false);
  const [editingPlan, setEditingPlan] = useState(false);
  const [planExtraDraft, setPlanExtraDraft] = useState(0);
  const [planTargetDraft, setPlanTargetDraft] = useState('');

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

  const minimumPayment = meta?.minimum_payment ?? null;
  const hasPlan =
    (meta?.plan_monthly_extra ?? 0) > 0 || meta?.plan_target_month != null;
  const canPay = reserved + uncovered > 0;

  const openPayModal = (defaultAmount?: number) => {
    dispatch(
      pushModal({
        modal: {
          name: 'pay-tracked-card',
          options: { accountId: account.id, defaultAmount },
        },
      }),
    );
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
        />
        <MoneyPill
          label={<Trans>Payment Available</Trans>}
          binding={bindings.cardReserved(account.id)}
          testId={`card-reserved-to-pay-${account.id}`}
        />
        <MoneyPill
          label={<Trans>Funded</Trans>}
          binding={bindings.cardFundedRemaining(account.id)}
          testId={`card-funded-remaining-${account.id}`}
        />
        <MoneyPill
          label={<Trans>Planned</Trans>}
          binding={bindings.cardPlannedRemaining(account.id)}
          testId={`card-planned-remaining-${account.id}`}
        />
        <View style={{ gap: 2, minWidth: 120 }}>
          <Text style={{ ...styles.smallText, color: theme.pageTextLight }}>
            <Trans>Minimum payment</Trans>
          </Text>
          {editingMinimum ? (
            <View data-testid="card-minimum-input">
              <AmountInput
                value={minimumPayment ?? 0}
                sign="+"
                onUpdate={value => {
                  void send('account-card-set-minimum', {
                    accountId: account.id,
                    minimumPayment: value,
                    month: currentMonth,
                  });
                  setEditingMinimum(false);
                }}
                onEnter={(_e, amount) => {
                  if (amount != null) {
                    void send('account-card-set-minimum', {
                      accountId: account.id,
                      minimumPayment: amount,
                      month: currentMonth,
                    });
                    setEditingMinimum(false);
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
          onPress={() => openPayModal(reserved > 0 ? reserved : uncovered)}
        >
          <Trans>Pay</Trans>
        </Button>
        {uncovered > 0 && (
          <Button
            variant="normal"
            data-testid="pay-tracked-card-uncovered"
            onPress={() => openPayModal(reserved + uncovered)}
          >
            <Trans>Pay uncovered</Trans>
          </Button>
        )}
        {minimumPayment != null && minimumPayment > 0 && (
          <Button
            variant="normal"
            data-testid="pay-tracked-card-minimum"
            onPress={() =>
              openPayModal(Math.min(minimumPayment, reserved + uncovered))
            }
          >
            <Trans>Pay minimum</Trans>
          </Button>
        )}
      </View>

      <View style={{ gap: 6 }} data-testid="card-paydown-plan">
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
                sign="+"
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
                data-testid="card-paydown-plan-save"
                onPress={() => {
                  const target =
                    planTargetDraft.trim() === ''
                      ? null
                      : /^\d{4}-\d{2}$/.test(planTargetDraft.trim())
                        ? planTargetDraft.trim()
                        : null;
                  void send('account-card-set-paydown-plan', {
                    accountId: account.id,
                    monthlyExtra: planExtraDraft > 0 ? planExtraDraft : null,
                    targetMonth: target,
                  });
                  setEditingPlan(false);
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
                    void send('account-card-set-paydown-plan', {
                      accountId: account.id,
                      monthlyExtra: null,
                      targetMonth: null,
                    });
                    setEditingPlan(false);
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
            <Button
              variant="bare"
              data-testid="card-paydown-plan-edit"
              onPress={() => {
                setPlanExtraDraft(meta?.plan_monthly_extra ?? 0);
                setPlanTargetDraft(dbMonthToString(meta?.plan_target_month));
                setEditingPlan(true);
              }}
            >
              {hasPlan ? <Trans>Edit plan</Trans> : <Trans>Create plan</Trans>}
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
