import { useTranslation } from 'react-i18next';

import { View } from '@actual-app/components/view';

import { useUpdateAccountMutation } from '#accounts';
import { AccountTypeSelect } from '#components/accounts/AccountTypeSelect';
import {
  Modal,
  ModalCloseButton,
  ModalHeader,
  ModalTitle,
} from '#components/common/Modal';
import { FormField, FormLabel } from '#components/forms';
import { useAccount } from '#hooks/useAccount';
import type { Modal as ModalType } from '#modals/modalsSlice';

type EditAccountTypeModalProps = Extract<
  ModalType,
  { name: 'edit-account-type' }
>['options'];

export function EditAccountTypeModal({ accountId }: EditAccountTypeModalProps) {
  const { t } = useTranslation();
  const account = useAccount(accountId);
  const { mutate: updateAccount } = useUpdateAccountMutation();

  if (!account) {
    return null;
  }

  return (
    <Modal name="edit-account-type">
      {({ state }) => (
        <>
          <ModalHeader
            title={<ModalTitle title={t('Account type')} shrinkOnOverflow />}
            rightContent={<ModalCloseButton onPress={() => state.close()} />}
          />
          <View style={{ paddingBottom: 10 }}>
            <FormField>
              <FormLabel title={t('Type')} htmlFor="edit-account-type" />
              <AccountTypeSelect
                id="edit-account-type"
                value={account.type}
                onChange={type => {
                  updateAccount({
                    account: { id: account.id, type },
                  });
                  state.close();
                }}
              />
            </FormField>
          </View>
        </>
      )}
    </Modal>
  );
}
