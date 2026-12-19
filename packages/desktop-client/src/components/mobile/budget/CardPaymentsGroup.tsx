import { useCallback } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Card } from '@actual-app/components/card';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import * as monthUtils from '@actual-app/core/shared/months';
import type { AccountEntity } from '@actual-app/core/types/models';
import { AutoTextSize } from 'auto-text-size';

import { useTrackedCreditCards } from '#components/budget/CardPayments';
import { CardUnderfundedMark } from '#components/budget/CardUnderfundedMark';
import { makeAmountGrey } from '#components/budget/util';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { CellValue } from '#components/spreadsheet/CellValue';
import { useFormat } from '#hooks/useFormat';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { useUndo } from '#hooks/useUndo';
import { pushModal } from '#modals/modalsSlice';
import { useDispatch } from '#redux';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

import { getColumnWidth, PILL_STYLE, ROW_HEIGHT } from './BudgetTable';

type CardPaymentsGroupProps = {
  month: string;
  show3Columns: boolean;
  showBudgetedColumn: boolean;
  onBudgetAction: (month: string, action: string, args: unknown) => void;
};

function cardBindings(budgetType: string | undefined) {
  return budgetType === 'tracking' ? trackingBudget : envelopeBudget;
}

function ReservedAmount({
  accountId,
  isGroup,
  show3Columns,
}: {
  accountId?: AccountEntity['id'];
  isGroup?: boolean;
  show3Columns: boolean;
}) {
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);
  const format = useFormat();
  const columnWidth = getColumnWidth({ show3Columns });

  return (
    <View
      style={{
        width: columnWidth,
        justifyContent: 'center',
        alignItems: 'flex-end',
      }}
    >
      {isGroup ? (
        <CellValue<'envelope-budget' | 'tracking-budget', 'card-group-reserved'>
          binding={bindings.cardGroupReserved}
          type="financial"
        >
          {({ type, value }) => (
            <PrivacyFilter>
              <AutoTextSize
                as={Text}
                minFontSizePx={6}
                maxFontSizePx={12}
                mode="oneline"
                data-testid="card-group-reserved"
                style={{
                  ...styles.tnum,
                  fontWeight: '500',
                  textAlign: 'right',
                }}
              >
                {format(value, type)}
              </AutoTextSize>
            </PrivacyFilter>
          )}
        </CellValue>
      ) : (
        accountId && (
          <CellValue<'envelope-budget' | 'tracking-budget', 'card-reserved'>
            binding={bindings.cardReserved(accountId)}
            type="financial"
          >
            {({ type, value }) => (
              <PrivacyFilter>
                <AutoTextSize
                  as={Text}
                  minFontSizePx={6}
                  maxFontSizePx={12}
                  mode="oneline"
                  data-testid={`card-reserved-${accountId}`}
                  style={{
                    ...styles.tnum,
                    textAlign: 'right',
                  }}
                >
                  {format(value, type)}
                </AutoTextSize>
              </PrivacyFilter>
            )}
          </CellValue>
        )
      )}
    </View>
  );
}

function PlannedAmount({
  accountId,
  isGroup,
  month,
  onBudgetAction,
  show3Columns,
  showBudgetedColumn,
  accountName,
}: {
  accountId?: AccountEntity['id'];
  isGroup?: boolean;
  month: string;
  onBudgetAction: (month: string, action: string, args: unknown) => void;
  show3Columns: boolean;
  showBudgetedColumn: boolean;
  accountName?: string;
}) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const format = useFormat();
  const { showUndoNotification } = useUndo();
  const [budgetType] = useSyncedPref('budgetType');
  const bindings = cardBindings(budgetType);
  const columnWidth = getColumnWidth({ show3Columns });

  const onOpenMenu = useCallback(() => {
    if (!accountId || !accountName) {
      return;
    }
    dispatch(
      pushModal({
        modal: {
          name: 'card-payment-menu',
          options: {
            accountId,
            accountName,
            month,
            onUpdateBudget: (amount: number) => {
              onBudgetAction(month, 'card-planned-amount', {
                account: accountId,
                amount,
              });
              showUndoNotification({
                message: t(
                  '{{accountName}} planned payment updated to {{amount}}.',
                  {
                    accountName,
                    amount: format(amount, 'financial'),
                  },
                ),
              });
            },
          },
        },
      }),
    );
  }, [
    accountId,
    accountName,
    dispatch,
    format,
    month,
    onBudgetAction,
    showUndoNotification,
    t,
  ]);

  if (!show3Columns && !showBudgetedColumn) {
    return null;
  }

  return (
    <View
      style={{
        width: columnWidth,
        justifyContent: 'center',
        alignItems: 'flex-end',
      }}
    >
      {isGroup ? (
        <CellValue<'envelope-budget' | 'tracking-budget', 'card-group-planned'>
          binding={bindings.cardGroupPlanned}
          type="financial"
        >
          {({ type, value }) => (
            <PrivacyFilter>
              <AutoTextSize
                as={Text}
                minFontSizePx={6}
                maxFontSizePx={12}
                mode="oneline"
                data-testid="card-group-planned"
                style={{
                  ...styles.tnum,
                  fontWeight: '500',
                  textAlign: 'right',
                  ...makeAmountGrey(value),
                }}
              >
                {format(value, type)}
              </AutoTextSize>
            </PrivacyFilter>
          )}
        </CellValue>
      ) : (
        accountId && (
          <CellValue<'envelope-budget' | 'tracking-budget', 'card-planned'>
            binding={bindings.cardPlanned(accountId)}
            type="financial"
          >
            {({ value }) => (
              <Button
                variant="bare"
                style={{
                  ...PILL_STYLE,
                  maxWidth: columnWidth,
                  ...makeAmountGrey(value),
                }}
                onPress={onOpenMenu}
                aria-label={t('Edit planned payment for {{accountName}}', {
                  accountName,
                })}
                data-testid={`card-planned-${accountId}`}
              >
                <PrivacyFilter>
                  <AutoTextSize
                    key={value}
                    as={Text}
                    minFontSizePx={6}
                    maxFontSizePx={12}
                    mode="oneline"
                    style={{
                      maxWidth: columnWidth,
                      textAlign: 'right',
                      fontSize: 12,
                      ...styles.tnum,
                    }}
                  >
                    {format(value || 0, 'financial')}
                  </AutoTextSize>
                </PrivacyFilter>
              </Button>
            )}
          </CellValue>
        )
      )}
    </View>
  );
}

function CardRow({
  name,
  month,
  accountId,
  isGroup,
  show3Columns,
  showBudgetedColumn,
  onBudgetAction,
}: {
  name: string;
  month: string;
  accountId?: AccountEntity['id'];
  isGroup?: boolean;
  show3Columns: boolean;
  showBudgetedColumn: boolean;
  onBudgetAction: (month: string, action: string, args: unknown) => void;
}) {
  const sidebarColumnWidth = getColumnWidth({
    show3Columns,
    isSidebar: true,
  });
  const columnWidth = getColumnWidth({ show3Columns });

  return (
    <View
      style={{
        height: ROW_HEIGHT,
        borderBottomWidth: 1,
        borderColor: theme.tableBorder,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 5,
        paddingRight: 5,
        backgroundColor: monthUtils.isCurrentMonth(month)
          ? isGroup
            ? theme.budgetHeaderCurrentMonth
            : theme.budgetCurrentMonth
          : isGroup
            ? theme.budgetHeaderOtherMonth
            : theme.budgetOtherMonth,
      }}
      data-testid={accountId ? `card-payment-${accountId}` : undefined}
    >
      <View
        style={{
          flex: 1,
          width: sidebarColumnWidth,
          justifyContent: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          minWidth: 0,
        }}
      >
        <Text
          style={{
            ...styles.smallText,
            fontWeight: isGroup ? '500' : undefined,
            textAlign: 'left',
          }}
          data-testid={isGroup ? 'card-payments-group' : undefined}
        >
          {isGroup ? <Trans>Card payments</Trans> : name}
        </Text>
        {!isGroup && accountId && <CardUnderfundedMark accountId={accountId} />}
      </View>
      <PlannedAmount
        accountId={accountId}
        isGroup={isGroup}
        month={month}
        onBudgetAction={onBudgetAction}
        show3Columns={show3Columns}
        showBudgetedColumn={showBudgetedColumn}
        accountName={isGroup ? undefined : name}
      />
      {(show3Columns || !showBudgetedColumn) && (
        <View style={{ width: columnWidth }} />
      )}
      <ReservedAmount
        accountId={accountId}
        isGroup={isGroup}
        show3Columns={show3Columns}
      />
    </View>
  );
}

export function CardPaymentsGroup({
  month,
  show3Columns,
  showBudgetedColumn,
  onBudgetAction,
}: CardPaymentsGroupProps) {
  const cards = useTrackedCreditCards();
  if (cards.length === 0) {
    return null;
  }

  return (
    <Card
      data-testid="card-payments"
      style={{
        marginTop: 4,
        marginBottom: 4,
      }}
    >
      <CardRow
        name=""
        month={month}
        isGroup
        show3Columns={show3Columns}
        showBudgetedColumn={showBudgetedColumn}
        onBudgetAction={onBudgetAction}
      />
      {cards.map(card => (
        <CardRow
          key={card.id}
          name={card.name}
          month={month}
          accountId={card.id}
          show3Columns={show3Columns}
          showBudgetedColumn={showBudgetedColumn}
          onBudgetAction={onBudgetAction}
        />
      ))}
    </Card>
  );
}
