import { useTranslation } from 'react-i18next';

import { Select } from '@actual-app/components/select';
import type { CSSProperties } from '@actual-app/components/styles';
import { isAccountType } from '@actual-app/core/shared/account-types';
import type { AccountType } from '@actual-app/core/shared/account-types';

type AccountTypeSelectProps = {
  value: string | null | undefined;
  onChange: (type: AccountType) => void;
  id?: string;
  'aria-labelledby'?: string;
  style?: CSSProperties;
};

function useAccountTypeOptions(): Array<[AccountType, string]> {
  const { t } = useTranslation();
  return [
    ['checking', t('Checking / Cash')],
    ['savings', t('Savings')],
    ['credit', t('Credit Card')],
    ['investment', t('Investment')],
    ['mortgage', t('Mortgage')],
    ['debt', t('Debt')],
    ['other', t('Other')],
  ];
}

export function AccountTypeSelect({
  value,
  onChange,
  id,
  'aria-labelledby': ariaLabelledBy,
  style,
}: AccountTypeSelectProps) {
  const { t } = useTranslation();
  const options = useAccountTypeOptions();

  return (
    <Select<AccountType | ''>
      id={id}
      aria-labelledby={ariaLabelledBy}
      options={options}
      value={isAccountType(value) ? value : ''}
      defaultLabel={t('Not set')}
      onChange={type => {
        if (isAccountType(type)) {
          onChange(type);
        }
      }}
      style={{ flex: 1, ...style }}
    />
  );
}
