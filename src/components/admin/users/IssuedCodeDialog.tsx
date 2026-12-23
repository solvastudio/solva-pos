import { useTranslation } from 'react-i18next'
import { OneTimeCodeDialog } from './OneTimeCodeDialog'

export interface IssuedCode {
  kind: 'invite' | 'reset'
  title: string
  code: string
  url: string
  expiryNotice: string
}

/** Shows an invite or reset code once. */
export function IssuedCodeDialog({ issued, onClose }: { issued: IssuedCode; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <OneTimeCodeDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={issued.title}
      codeLabel={
        issued.kind === 'invite'
          ? t('admin.users.invite.codeLabel')
          : t('admin.users.reset.codeLabel')
      }
      copyCodeLabel={t('admin.users.invite.copyCode')}
      urlLabel={
        issued.kind === 'invite'
          ? t('admin.users.invite.urlLabel')
          : t('admin.users.reset.urlLabel')
      }
      copyUrlLabel={t('admin.users.invite.copyUrl')}
      expiryNotice={issued.expiryNotice}
      onceNotice={
        issued.kind === 'invite'
          ? t('admin.users.invite.onceNotice')
          : t('admin.users.reset.onceNotice')
      }
      code={issued.code}
      url={issued.url}
    />
  )
}
