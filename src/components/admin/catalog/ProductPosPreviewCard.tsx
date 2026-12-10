import { useTranslation } from 'react-i18next'
import { Card, Chip } from '~/components/ui'
import type { ProductType } from '~/modules/catalog/shared'

export interface ProductPosPreviewCardProps {
  name: string
  code: string
  productType: ProductType
  isOpenPrice: boolean
}

/** How the product being edited will look in the POS. */
export function ProductPosPreviewCard({
  name,
  code,
  productType,
  isOpenPrice,
}: ProductPosPreviewCardProps) {
  const { t } = useTranslation()

  return (
    <div>
      <Card className="flex flex-col gap-2 p-4">
        <h3 className="text-caption font-semibold uppercase text-ink-soft">
          {t('admin.catalog.posPreviewTitle')}
        </h3>
        <div className="rounded-md border border-line bg-surface-sunken p-4">
          <p className="text-body font-semibold text-ink">
            {name.trim() || t('admin.catalog.nameLabel')}
          </p>
          <p className="font-mono text-caption text-ink-soft">{code.trim() || 'SKU'}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Chip
              status={productType === 'MENU_FNB' ? 'type_fnb' : 'type_retail'}
              label={t(`admin.catalog.type${productType}`)}
            />
            {isOpenPrice ? (
              <Chip status="open_price" label={t('admin.catalog.openPriceBadge')} />
            ) : null}
          </div>
        </div>
      </Card>
    </div>
  )
}
