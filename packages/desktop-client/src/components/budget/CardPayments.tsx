import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { styles } from '@actual-app/components/styles';
import { TextOneLine } from '@actual-app/components/text-one-line';
import { theme } from '@actual-app/components/theme';
import { Tooltip } from '@actual-app/components/tooltip';
import { View } from '@actual-app/components/view';
import { isCreditCardTrackingEnabled } from '@actual-app/core/shared/account-tracking';
import * as monthUtils from '@actual-app/core/shared/months';
import type { AccountEntity } from '@actual-app/core/types/models';

import { CellValue, CellValueText } from '#components/spreadsheet/CellValue';
import { Field, Row } from '#components/table';
import { useAccounts } from '#hooks/useAccounts';
import { useGlobalPref } from '#hooks/useGlobalPref';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

import { RenderMonths } from './RenderMonths';

export function useTrackedCreditCards(): AccountEntity[] {
  const { data: accounts = [] } = useAccounts();
  return accounts
    .filter(account => isCreditCardTrackingEnabled(account) && !account.closed)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function cardBindings(budgetType: string | undefined) {
  return budgetType === 'tracking' ? trackingBudget : envelopeBudget;
}

function CardReservedAmount({ accountId }: { accountId: AccountEntity['id'] }) {
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);

  return (
    <CellValue<'envelope-budget' | 'tracking-budget', 'card-reserved'>
      binding={bindings.cardReserved(accountId)}
      type="financial"
    >
      {props => (
        <CellValueText
          {...props}
          data-testid={`card-reserved-${accountId}`}
          style={styles.tnum}
        />
      )}
    </CellValue>
  );
}

function CardGroupReservedAmount() {
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);

  return (
    <CellValue<'envelope-budget' | 'tracking-budget', 'card-group-reserved'>
      binding={bindings.cardGroupReserved}
      type="financial"
    >
      {props => (
        <CellValueText
          {...props}
          data-testid="card-group-reserved"
          style={{ fontWeight: 600, ...styles.tnum }}
        />
      )}
    </CellValue>
  );
}

function CardPaymentsMonth({
  month,
  accountId,
  isGroup = false,
}: {
  month: string;
  accountId?: AccountEntity['id'];
  isGroup?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View
      style={{
        flex: 1,
        flexDirection: 'row',
        backgroundColor: monthUtils.isCurrentMonth(month)
          ? isGroup
            ? theme.budgetHeaderCurrentMonth
            : theme.budgetCurrentMonth
          : isGroup
            ? theme.budgetHeaderOtherMonth
            : theme.budgetOtherMonth,
      }}
    >
      <Field name="budgeted" width="flex" />
      <Field name="spent" width="flex" />
      <Field
        name="balance"
        width="flex"
        style={{
          paddingRight: styles.monthRightPadding,
          textAlign: 'right',
          fontWeight: isGroup ? 600 : undefined,
        }}
      >
        <Tooltip
          content={
            isGroup
              ? t('Money reserved to pay tracked credit cards')
              : t('Reserved to pay this card')
          }
          placement="bottom end"
          style={{ ...styles.tooltip, lineHeight: 1.5, padding: '6px 10px' }}
        >
          {isGroup ? (
            <CardGroupReservedAmount />
          ) : (
            accountId && <CardReservedAmount accountId={accountId} />
          )}
        </Tooltip>
      </Field>
    </View>
  );
}

function CardPaymentsSidebar({
  name,
  isGroup = false,
}: {
  name: ReactNode;
  isGroup?: boolean;
}) {
  const [categoryExpandedStatePref] = useGlobalPref('categoryExpandedState');
  const categoryExpandedState = categoryExpandedStatePref ?? 0;

  return (
    <View
      style={{
        width: 200 + 100 * categoryExpandedState,
        overflow: 'hidden',
        paddingLeft: 13,
        justifyContent: 'center',
        fontWeight: isGroup ? 600 : undefined,
        backgroundColor: isGroup ? theme.budgetHeaderCurrentMonth : undefined,
      }}
    >
      <TextOneLine data-testid={isGroup ? 'card-payments-group' : undefined}>
        {name}
      </TextOneLine>
    </View>
  );
}

export function CardPayments() {
  const cards = useTrackedCreditCards();
  if (cards.length === 0) {
    return null;
  }

  return (
    <View data-testid="card-payments">
      <Row
        collapsed
        style={{
          fontWeight: 600,
          backgroundColor: theme.budgetHeaderCurrentMonth,
        }}
      >
        <CardPaymentsSidebar name={<Trans>Card payments</Trans>} isGroup />
        <RenderMonths>
          {({ month }) => <CardPaymentsMonth month={month} isGroup />}
        </RenderMonths>
      </Row>
      {cards.map(card => (
        <Row
          key={card.id}
          collapsed
          style={{ backgroundColor: theme.budgetCurrentMonth }}
        >
          <CardPaymentsSidebar name={card.name} />
          <RenderMonths>
            {({ month }) => (
              <CardPaymentsMonth month={month} accountId={card.id} />
            )}
          </RenderMonths>
        </Row>
      ))}
    </View>
  );
}
