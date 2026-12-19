import { useContext } from 'react';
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

import { makeAmountGrey } from '#components/budget/util';
import { CellValue, CellValueText } from '#components/spreadsheet/CellValue';
import { Field, Row, SheetCell } from '#components/table';
import { useAccounts } from '#hooks/useAccounts';
import { useFormat } from '#hooks/useFormat';
import { useGlobalPref } from '#hooks/useGlobalPref';
import { SheetNameProvider } from '#hooks/useSheetName';
import { useSyncedPref } from '#hooks/useSyncedPref';
import type { Binding } from '#spreadsheet';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

import { CardUnderfundedMark } from './CardUnderfundedMark';
import { MonthsContext } from './MonthsContext';
import { RenderMonths } from './RenderMonths';

type BudgetSheet = 'envelope-budget' | 'tracking-budget';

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

function CardGroupPlannedAmount() {
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);

  return (
    <CellValue<'envelope-budget' | 'tracking-budget', 'card-group-planned'>
      binding={bindings.cardGroupPlanned}
      type="financial"
    >
      {props => (
        <CellValueText
          {...props}
          data-testid="card-group-planned"
          style={{
            fontWeight: 600,
            ...makeAmountGrey(props.value),
            ...styles.tnum,
          }}
        />
      )}
    </CellValue>
  );
}

function CardPaymentsMonth({
  month,
  accountId,
  isGroup = false,
  editing = false,
  onEdit,
  onBudgetAction,
}: {
  month: string;
  accountId?: AccountEntity['id'];
  isGroup?: boolean;
  editing?: boolean;
  onEdit?: (id: AccountEntity['id'] | null, month?: string) => void;
  onBudgetAction?: (month: string, action: string, arg: unknown) => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [budgetType] = useSyncedPref('budgetType');

  const plannedBinding: Binding<BudgetSheet, 'card-planned'> | undefined =
    accountId
      ? budgetType === 'tracking'
        ? trackingBudget.cardPlanned(accountId)
        : envelopeBudget.cardPlanned(accountId)
      : undefined;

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
      {isGroup ? (
        <Field
          name="budgeted"
          width="flex"
          style={{
            fontWeight: 600,
            textAlign: 'right',
            ...styles.tnum,
          }}
        >
          <Tooltip
            content={t('Extra principal assigned to tracked cards')}
            placement="bottom end"
            style={{ ...styles.tooltip, lineHeight: 1.5, padding: '6px 10px' }}
          >
            <CardGroupPlannedAmount />
          </Tooltip>
        </Field>
      ) : (
        plannedBinding &&
        accountId &&
        onEdit &&
        onBudgetAction && (
          <SheetCell<BudgetSheet, 'card-planned'>
            name="budget"
            exposed={editing}
            focused={editing}
            width="flex"
            onExpose={() => onEdit(accountId, month)}
            style={{ ...(editing && { zIndex: 100 }), ...styles.tnum }}
            textAlign="right"
            valueStyle={{
              cursor: 'default',
              margin: 1,
              padding: '0 4px',
              borderRadius: 4,
              ':hover': {
                boxShadow: 'inset 0 0 0 1px ' + theme.pageTextSubdued,
                backgroundColor: theme.budgetCurrentMonth,
              },
            }}
            valueProps={{
              binding: plannedBinding,
              type: 'financial',
              getValueStyle: makeAmountGrey,
              formatExpr: format.forEdit,
              unformatExpr: format.fromEdit,
            }}
            inputProps={{
              onBlur: () => {
                onEdit(null);
              },
              style: {
                backgroundColor: theme.budgetCurrentMonth,
              },
              'data-testid': `card-planned-input-${accountId}`,
            }}
            onSave={(parsedIntegerAmount: number | null) => {
              onBudgetAction(month, 'card-planned-amount', {
                account: accountId,
                amount: parsedIntegerAmount ?? 0,
              });
            }}
          />
        )
      )}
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
              : t('Reserved to pay this card (Funded + Planned)')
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
  mark,
}: {
  name: ReactNode;
  isGroup?: boolean;
  mark?: ReactNode;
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
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          minWidth: 0,
        }}
      >
        <TextOneLine
          data-testid={isGroup ? 'card-payments-group' : undefined}
          style={{ minWidth: 0 }}
        >
          {name}
        </TextOneLine>
        {mark}
      </View>
    </View>
  );
}

type CardPaymentsProps = {
  editingCell?: { id: string; cell: string } | null;
  onEditMonth?: (id: AccountEntity['id'] | null, month?: string) => void;
  onBudgetAction?: (month: string, action: string, arg: unknown) => void;
};

export function CardPayments({
  editingCell = null,
  onEditMonth,
  onBudgetAction,
}: CardPaymentsProps) {
  const cards = useTrackedCreditCards();
  const monthsContext = useContext(MonthsContext);
  const statusMonth = monthsContext?.months?.[0];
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
          data-testid={`card-payment-${card.id}`}
        >
          <CardPaymentsSidebar
            name={card.name}
            mark={
              statusMonth ? (
                <SheetNameProvider name={monthUtils.sheetForMonth(statusMonth)}>
                  <CardUnderfundedMark accountId={card.id} />
                </SheetNameProvider>
              ) : null
            }
          />
          <RenderMonths>
            {({ month }) => (
              <CardPaymentsMonth
                month={month}
                accountId={card.id}
                editing={
                  !!editingCell &&
                  editingCell.id === card.id &&
                  editingCell.cell === month
                }
                onEdit={onEditMonth}
                onBudgetAction={onBudgetAction}
              />
            )}
          </RenderMonths>
        </Row>
      ))}
    </View>
  );
}
