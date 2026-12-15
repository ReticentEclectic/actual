import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { spacing } from '@actual-app/components/tokens';
import { View } from '@actual-app/components/view';
import { amountToInteger, integerToAmount } from '@actual-app/core/shared/util';

import { MobileSheet } from '#components/mobile/MobileSheet';
import { AmountInput } from '#components/mobile/transactions/AmountInput';
import { CALCULATOR_KEYBOARD_HEIGHT } from '#components/mobile/transactions/CalculatorKeyboard';
import { useFeatureFlag } from '#hooks/useFeatureFlag';
import { useSheetValue } from '#hooks/useSheetValue';
import { useSyncedPref } from '#hooks/useSyncedPref';
import type { Modal as ModalType } from '#modals/modalsSlice';
import type { Binding } from '#spreadsheet';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

type BudgetSheet = 'envelope-budget' | 'tracking-budget';

type DebtBudgetMenuModalProps = Extract<
  ModalType,
  { name: 'debt-budget-menu' }
>['options'];

export function DebtBudgetMenuModal({
  accountId,
  accountName,
  month,
  onUpdateBudget,
}: DebtBudgetMenuModalProps) {
  const { t } = useTranslation();
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');
  const isMobileCalculatorEnabled = useFeatureFlag('mobileCalculator');
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);

  const binding: Binding<'envelope-budget' | 'tracking-budget', 'debt-budget'> =
    budgetType === 'tracking'
      ? trackingBudget.debtBudgeted(accountId)
      : envelopeBudget.debtBudgeted(accountId);
  const budgeted = useSheetValue<BudgetSheet, 'debt-budget'>(binding) ?? 0;

  return (
    <MobileSheet
      name="debt-budget-menu"
      title={accountName}
      wrapperStyle={{
        paddingBottom: isCalculatorOpen ? CALCULATOR_KEYBOARD_HEIGHT : 0,
      }}
    >
      {({ close }) => (
        <View
          style={{
            justifyContent: 'center',
            alignItems: 'center',
            padding: `${spacing.xs}px ${spacing.md}px ${spacing.md}px`,
          }}
        >
          <Text
            style={{
              ...styles.smallText,
              color: theme.pageTextLight,
              marginBottom: spacing.xxs,
            }}
          >
            <Trans>Budgeted</Trans>
          </Text>
          <AmountInput
            value={integerToAmount(budgeted)}
            onEnter={close}
            discardOnBlur
            onChange={amount => onUpdateBudget(amountToInteger(amount))}
            onFocus={() => setIsCalculatorOpen(isMobileCalculatorEnabled)}
            onBlur={() => setIsCalculatorOpen(false)}
            data-testid="debt-budget-amount"
            variant="large"
            aria-label={t('Budgeted amount for {{accountName}}', {
              accountName,
            })}
          />
          <Text
            style={{
              ...styles.smallText,
              color: theme.pageTextSubdued,
              marginTop: spacing.sm,
              textAlign: 'center',
            }}
          >
            {t(
              'Planned assign for {{month}} into payment Available (extra principal / unfunded paydown). Funded card spend is already covered — do not re-assign it here. Pay the card from the account view.',
              { month },
            )}
          </Text>
        </View>
      )}
    </MobileSheet>
  );
}
