import { Trans, useTranslation } from 'react-i18next';

import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { spacing } from '@actual-app/components/tokens';
import { View } from '@actual-app/components/view';
import {
  canToggleCreditCardTracking,
  isCreditCardTrackingEnabled,
} from '@actual-app/core/shared/account-tracking';

import { useUpdateAccountMutation } from '#accounts';
import { AccountTypeSelect } from '#components/accounts/AccountTypeSelect';
import { MobileSheet } from '#components/mobile/MobileSheet';
import { MobileSheetNotes } from '#components/mobile/MobileSheetNotes';
import { MobileSheetRow } from '#components/mobile/MobileSheetRow';
import { MobileSheetSection } from '#components/mobile/MobileSheetSection';
import { validateAccountName } from '#components/util/accountValidation';
import { useAccount } from '#hooks/useAccount';
import { useAccounts } from '#hooks/useAccounts';
import { useNotes } from '#hooks/useNotes';
import { useSyncedPref } from '#hooks/useSyncedPref';
import { pushModal } from '#modals/modalsSlice';
import type { Modal as ModalType } from '#modals/modalsSlice';
import { useDispatch } from '#redux';

type AccountMenuModalProps = Extract<
  ModalType,
  { name: 'account-menu' }
>['options'];

export function AccountMenuModal({
  accountId,
  onSave,
  onCloseAccount,
  onReopenAccount,
  onEditNotes,
  onClose,
  onReconcile,
}: AccountMenuModalProps) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const account = useAccount(accountId);
  const { data: accounts = [] } = useAccounts();
  const { mutate: updateAccount } = useUpdateAccountMutation();
  const notes = useNotes(`account-${accountId}`);
  const [showBalances, setShowBalances] = useSyncedPref(
    `show-balances-${accountId}`,
  );
  const [hideReconciled, setHideReconciled] = useSyncedPref(
    `hide-reconciled-${accountId}`,
  );

  if (!account) {
    return null;
  }

  const onRename = (newName: string) => {
    const error = validateAccountName(newName, accountId, accounts);
    if (error) {
      return error;
    }
    onSave?.({ ...account, name: newName });
  };

  return (
    <MobileSheet
      name="account-menu"
      title={account.name}
      onTitleUpdate={onRename}
      onClose={onClose}
    >
      {({ editTitle, isEditingTitle }) => (
        <>
          {notes && <MobileSheetNotes notes={notes} />}

          <MobileSheetSection>
            <View
              style={{
                width: '100%',
                minHeight: styles.mobileMinHeight,
                justifyContent: 'center',
                padding: `${spacing.sm}px ${spacing.lg}px`,
                borderTop: `1px solid ${theme.tooltipBorder}`,
                gap: spacing.sm,
              }}
            >
              <Text style={{ ...styles.mediumText, color: theme.pageText }}>
                <Trans>Type</Trans>
              </Text>
              <AccountTypeSelect
                value={account.type}
                onChange={type =>
                  updateAccount({
                    account: { id: account.id, type },
                  })
                }
              />
            </View>
            {!isEditingTitle && (
              <MobileSheetRow label={t('Rename')} onPress={editTitle} />
            )}
            <MobileSheetRow
              label={t('Edit notes')}
              onPress={() => onEditNotes?.(account.id)}
            />
            <MobileSheetRow
              label={t('Set account group')}
              onPress={() =>
                dispatch(
                  pushModal({
                    modal: {
                      name: 'account-groups',
                      options: { accountId: account.id },
                    },
                  }),
                )
              }
            />
            {canToggleCreditCardTracking(account) && (
              <MobileSheetRow
                label={
                  isCreditCardTrackingEnabled(account)
                    ? t('Disable credit card tracking')
                    : t('Enable credit card tracking')
                }
                onPress={() =>
                  updateAccount({
                    account: {
                      ...account,
                      debt_tracking: isCreditCardTrackingEnabled(account)
                        ? 0
                        : 1,
                    },
                  })
                }
              />
            )}
            {isCreditCardTrackingEnabled(account) && !account.closed && (
              <MobileSheetRow
                label={t('Pay card')}
                onPress={() =>
                  dispatch(
                    pushModal({
                      modal: {
                        name: 'pay-tracked-card',
                        options: { accountId: account.id },
                      },
                    }),
                  )
                }
              />
            )}
            {onReconcile && (
              <MobileSheetRow
                label={t('Reconcile')}
                onPress={() => onReconcile()}
              />
            )}
            <MobileSheetRow
              label={
                showBalances === 'true'
                  ? t('Hide running balance')
                  : t('Show running balance')
              }
              onPress={() => {
                setShowBalances(showBalances === 'true' ? 'false' : 'true');
              }}
            />
            <MobileSheetRow
              label={
                hideReconciled !== 'true'
                  ? t('Hide reconciled transactions')
                  : t('Show reconciled transactions')
              }
              onPress={() => {
                setHideReconciled(hideReconciled === 'true' ? 'false' : 'true');
              }}
            />
            {account.closed ? (
              <MobileSheetRow
                label={t('Reopen account')}
                onPress={() => onReopenAccount?.(account.id)}
              />
            ) : (
              <MobileSheetRow
                label={t('Close account')}
                isDestructive
                onPress={() => onCloseAccount?.(account.id)}
              />
            )}
          </MobileSheetSection>
        </>
      )}
    </MobileSheet>
  );
}
