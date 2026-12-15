import { useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { SvgExpandArrow } from '@actual-app/components/icons/v0';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { TextOneLine } from '@actual-app/components/text-one-line';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';

import { makeAmountGrey } from '#components/budget/util';
import type { CardPaymentGroup, CardPaymentLeaf } from '#components/budget/util';
import { CellValue, CellValueText } from '#components/spreadsheet/CellValue';
import { Field, Row, SheetCell } from '#components/table';
import { useFormat } from '#hooks/useFormat';
import { useGlobalPref } from '#hooks/useGlobalPref';
import { useNavigate } from '#hooks/useNavigate';
import { useSyncedPref } from '#hooks/useSyncedPref';
import type { Binding } from '#spreadsheet';
import { envelopeBudget, trackingBudget } from '#spreadsheet/bindings';

import { RenderMonths } from './RenderMonths';

type BudgetSheet = 'envelope-budget' | 'tracking-budget';

type CardPaymentCategoryProps = {
  leaf: CardPaymentLeaf;
  group: CardPaymentGroup;
  editingCell: { id: string; cell: string } | null;
  collapsed: boolean;
  onEditMonth: (id: CardPaymentLeaf['id'], month: string) => void;
  onToggleCollapse: (id: CardPaymentGroup['id']) => void;
  onBudgetAction: (month: string, action: string, arg: unknown) => void;
};

export function CardPaymentGroupHeader({
  group,
  collapsed,
  onToggleCollapse,
}: {
  group: CardPaymentGroup;
  collapsed: boolean;
  onToggleCollapse: (id: CardPaymentGroup['id']) => void;
}) {
  const { t } = useTranslation();
  const [categoryExpandedStatePref] = useGlobalPref('categoryExpandedState');
  const categoryExpandedState = categoryExpandedStatePref ?? 0;
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');

  const groupBudgeted: Binding<BudgetSheet, 'debt-group-budget'> =
    budgetType === 'tracking'
      ? trackingBudget.debtGroupBudgeted
      : envelopeBudget.debtGroupBudgeted;
  const groupSpent: Binding<BudgetSheet, 'debt-group-sum-amount'> =
    budgetType === 'tracking'
      ? trackingBudget.debtGroupSumAmount
      : envelopeBudget.debtGroupSumAmount;
  const groupBalance: Binding<BudgetSheet, 'debt-group-leftover'> =
    budgetType === 'tracking'
      ? trackingBudget.debtGroupBalance
      : envelopeBudget.debtGroupBalance;

  return (
    <Row
      collapsed
      style={{
        fontWeight: 600,
        backgroundColor: theme.budgetHeaderCurrentMonth,
      }}
    >
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View
          style={{
            width: 200 + 100 * categoryExpandedState,
            flexDirection: 'row',
            alignItems: 'center',
            paddingLeft: 5,
          }}
        >
          <Button
            variant="bare"
            aria-label={
              collapsed
                ? t('Expand {{group}} group', { group: group.name })
                : t('Collapse {{group}} group', { group: group.name })
            }
            onPress={() => onToggleCollapse(group.id)}
            style={{ padding: 3, marginRight: 2 }}
          >
            <SvgExpandArrow
              width={8}
              height={8}
              style={{
                transition: 'transform .1s',
                transform: collapsed ? 'rotate(-90deg)' : '',
              }}
            />
          </Button>
          <Text style={{ fontWeight: 600 }}>{group.name}</Text>
        </View>

        <RenderMonths>
          {() => (
            <View
              style={{
                flex: 1,
                flexDirection: 'row',
                backgroundColor: theme.budgetHeaderCurrentMonth,
              }}
            >
              <Field
                name="budgeted"
                width="flex"
                style={{
                  fontWeight: 600,
                  textAlign: 'right',
                  ...styles.tnum,
                }}
              >
                <CellValue<BudgetSheet, 'debt-group-budget'>
                  binding={groupBudgeted}
                  type="financial"
                >
                  {props => (
                    <CellValueText
                      {...props}
                      style={{
                        ...makeAmountGrey(props.value),
                        fontWeight: 600,
                      }}
                    />
                  )}
                </CellValue>
              </Field>
              <Field
                name="spent"
                width="flex"
                style={{
                  fontWeight: 600,
                  textAlign: 'right',
                  ...styles.tnum,
                }}
              >
                <CellValue<BudgetSheet, 'debt-group-sum-amount'>
                  binding={groupSpent}
                  type="financial"
                >
                  {props => (
                    <CellValueText
                      {...props}
                      style={{
                        ...makeAmountGrey(props.value),
                        fontWeight: 600,
                      }}
                    />
                  )}
                </CellValue>
              </Field>
              <Field
                name="balance"
                width="flex"
                style={{
                  fontWeight: 600,
                  textAlign: 'right',
                  paddingRight: styles.monthRightPadding,
                  ...styles.tnum,
                }}
              >
                <CellValue<BudgetSheet, 'debt-group-leftover'>
                  binding={groupBalance}
                  type="financial"
                >
                  {props => (
                    <CellValueText
                      {...props}
                      style={{
                        ...makeAmountGrey(props.value),
                        fontWeight: 600,
                      }}
                    />
                  )}
                </CellValue>
              </Field>
            </View>
          )}
        </RenderMonths>
      </View>
    </Row>
  );
}

function CardPaymentCategoryMonth({
  leaf,
  month,
  editing,
  onEdit,
  onBudgetAction,
}: {
  leaf: CardPaymentLeaf;
  month: string;
  editing: boolean;
  onEdit: (id: CardPaymentLeaf['id'] | null, month?: string) => void;
  onBudgetAction: (month: string, action: string, arg: unknown) => void;
}) {
  const format = useFormat();
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');

  const budgeted: Binding<BudgetSheet, 'debt-budget'> =
    budgetType === 'tracking'
      ? trackingBudget.debtBudgeted(leaf.id)
      : envelopeBudget.debtBudgeted(leaf.id);
  const spent: Binding<BudgetSheet, 'debt-sum-amount'> =
    budgetType === 'tracking'
      ? trackingBudget.debtSumAmount(leaf.id)
      : envelopeBudget.debtSumAmount(leaf.id);
  const balance: Binding<BudgetSheet, 'debt-leftover'> =
    budgetType === 'tracking'
      ? trackingBudget.debtBalance(leaf.id)
      : envelopeBudget.debtBalance(leaf.id);

  return (
    <View
      style={{
        flex: 1,
        flexDirection: 'row',
        backgroundColor: theme.budgetCurrentMonth,
      }}
      data-testid="card-payment-month"
    >
      <SheetCell<BudgetSheet, 'debt-budget'>
        name="budget"
        exposed={editing}
        focused={editing}
        width="flex"
        onExpose={() => onEdit(leaf.id, month)}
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
          binding: budgeted,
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
        }}
        onSave={(parsedIntegerAmount: number | null) => {
          onBudgetAction(month, 'debt-budget-amount', {
            account: leaf.id,
            amount: parsedIntegerAmount ?? 0,
          });
        }}
      />
      <Field name="spent" width="flex" style={{ textAlign: 'right' }}>
        <CellValue<BudgetSheet, 'debt-sum-amount'>
          binding={spent}
          type="financial"
        >
          {props => (
            <CellValueText
              {...props}
              style={{ ...makeAmountGrey(props.value), ...styles.tnum }}
            />
          )}
        </CellValue>
      </Field>
      <Field
        name="balance"
        width="flex"
        style={{
          textAlign: 'right',
          paddingRight: styles.monthRightPadding,
        }}
      >
        <CellValue<BudgetSheet, 'debt-leftover'>
          binding={balance}
          type="financial"
        >
          {props => (
            <CellValueText
              {...props}
              style={{ ...makeAmountGrey(props.value), ...styles.tnum }}
            />
          )}
        </CellValue>
      </Field>
    </View>
  );
}

export function CardPaymentCategory({
  leaf,
  editingCell,
  onEditMonth,
  onBudgetAction,
}: CardPaymentCategoryProps) {
  const navigate = useNavigate();
  const [categoryExpandedStatePref] = useGlobalPref('categoryExpandedState');
  const categoryExpandedState = categoryExpandedStatePref ?? 0;

  return (
    <Row
      collapsed
      style={{ backgroundColor: theme.budgetCurrentMonth }}
      data-testid={`card-payment-${leaf.id}`}
    >
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View
          style={{
            width: 200 + 100 * categoryExpandedState,
            overflow: 'hidden',
            paddingLeft: 13,
            justifyContent: 'center',
          }}
        >
          <Button
            variant="bare"
            style={{
              justifyContent: 'flex-start',
              padding: '0 4px',
              maxWidth: '100%',
            }}
            onPress={() => navigate(`/accounts/${leaf.id}`)}
          >
            <TextOneLine>{leaf.name}</TextOneLine>
          </Button>
        </View>

        <RenderMonths>
          {({ month }) => (
            <CardPaymentCategoryMonth
              leaf={leaf}
              month={month}
              editing={
                !!editingCell &&
                editingCell.id === leaf.id &&
                editingCell.cell === month
              }
              onEdit={(id, editMonth) => onEditMonth(id ?? '', editMonth ?? '')}
              onBudgetAction={onBudgetAction}
            />
          )}
        </RenderMonths>
      </View>
    </Row>
  );
}
