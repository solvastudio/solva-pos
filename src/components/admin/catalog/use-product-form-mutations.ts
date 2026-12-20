import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useToast } from '~/components/ui'
import {
  createProductFn,
  deactivateProductFn,
  updateProductFn,
} from '~/functions/catalog/catalog-write.fn'
import { useTenantNavigate } from '~/hooks/use-tenant-navigate'
import { useTranslate } from '~/hooks/use-translate'
import type { AdminProductDetail } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'
import { parseDraftAttributes, type useProductFormFields } from './use-product-form-fields'

export interface UseProductFormMutationsArgs {
  tenantSlug: string
  prod: AdminProductDetail['product'] | null
  fields: ReturnType<typeof useProductFormFields>
  /** True while the code is still the generated suggestion. */
  codeIsAuto: boolean
  refreshCodeSuggestion: () => void
  setFormError: (message: string | null) => void
  setConfirmDeactivate: (open: boolean) => void
}

/** Save and deactivate requests of the product form. */
export function useProductFormMutations({
  tenantSlug,
  prod,
  fields,
  codeIsAuto,
  refreshCodeSuggestion,
  setFormError,
  setConfirmDeactivate,
}: UseProductFormMutationsArgs) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const toast = useToast()
  const navigate = useTenantNavigate()
  const queryClient = useQueryClient()
  const {
    name,
    code,
    categoryId,
    productType,
    baseUomId,
    barcode,
    trackStock,
    taxable,
    taxCode,
    isOpenPrice,
    isSellable,
    isActive,
    setIsActive,
    hasVariants,
    draftAttrs,
  } = fields

  const saveMut = useMutation({
    retry: 0,
    mutationFn: async (vars: { renameSkuPrefix?: boolean } = {}) => {
      if (prod) {
        return updateProductFn({
          data: {
            id: prod.id,
            categoryId,
            code: code.trim(),
            name: name.trim(),
            productType,
            baseUomId,
            trackStock,
            taxable,
            taxCode: taxCode === '' ? null : taxCode,
            isActive,
            isOpenPrice,
            isSellable: productType === 'RETAIL' ? isSellable : true,
            ...(vars.renameSkuPrefix !== undefined ? { renameSkuPrefix: vars.renameSkuPrefix } : {}),
          },
        })
      }
      const attrsPayload = hasVariants
        ? parseDraftAttributes(draftAttrs).map((a) => ({ name: a.name, values: a.values }))
        : undefined
      return createProductFn({
        data: {
          categoryId,
          code: code.trim(),
          codeSource: codeIsAuto ? 'auto' : 'manual',
          name: name.trim(),
          productType,
          hasVariants,
          baseUomId,
          trackStock,
          taxable,
          taxCode: taxCode === '' ? null : taxCode,
          isOpenPrice,
          isSellable: productType === 'RETAIL' ? isSellable : true,
          isActive,
          barcode: !hasVariants && barcode.trim() ? barcode.trim() : null,
          attributes: attrsPayload,
        },
      })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setFormError(translate(res.errorKey, res.errorParams))
        // A generated code may have been taken meanwhile; fetch the next free one.
        if (codeIsAuto) refreshCodeSuggestion()
        return
      }
      setFormError(null)
      queryClient.invalidateQueries({ queryKey: qk.products(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.catalog.saved') })
      if (!prod && res.data && 'product' in res.data) {
        void navigate({
          to: '/$tenant/admin/catalog/$productId',
          params: { productId: res.data.product.id },
          replace: true,
          ignoreBlocker: true,
        })
      } else if (prod) {
        queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, prod.id) })
      }
    },
    onError: (err) => setFormError(err.message),
  })

  const deactivateMut = useMutation({
    retry: 0,
    mutationFn: async () => {
      if (!prod) throw new Error('Missing product')
      return deactivateProductFn({ data: { id: prod.id } })
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setFormError(translate(res.errorKey, res.errorParams))
        setConfirmDeactivate(false)
        return
      }
      setConfirmDeactivate(false)
      setIsActive(false)
      queryClient.invalidateQueries({ queryKey: qk.products(tenantSlug) })
      if (prod) {
        queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, prod.id) })
      }
      toast.show({ tone: 'info', message: t('admin.catalog.deactivated') })
    },
    onError: (err) => {
      setFormError(err.message)
      setConfirmDeactivate(false)
    },
  })

  return { saveMut, deactivateMut }
}
