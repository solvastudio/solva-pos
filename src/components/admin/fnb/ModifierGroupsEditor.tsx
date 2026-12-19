import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFormIssues, type FormIssue } from '~/hooks/use-form-issues'
import { useLang } from '~/hooks/use-lang'
import { Button, EmptyState, Plus, Select, TriangleAlert, useToast, Utensils } from '~/components/ui'
import {
  createModifierGroupFn,
  deleteModifierFn,
  deleteModifierGroupFn,
  linkModifierGroupProductFn,
  unlinkModifierGroupProductFn,
  updateModifierGroupFn,
} from '~/functions/catalog/modifier.fn'
import type { ModifierSelectionType } from '~/lib/contracts'
import type { ModifierView, ProductModifierGroupView } from '~/modules/catalog/shared'
import {
  modifierGroupsQueryOptions,
  productModifierGroupsQueryOptions,
} from '~/queries/catalog.queries'
import { qk } from '~/queries/keys'
import { ModifierBulkLinkDialog } from './ModifierBulkLinkDialog'
import { ModifierConfirmDialog } from './ModifierConfirmDialog'
import { ModifierDialog } from './ModifierDialog'
import { ModifierOutletDialog } from './ModifierOutletDialog'
import { ModifierGroupCard } from './ModifierGroupCard'
import { ModifierGroupDialog } from './ModifierGroupDialog'

export interface ModifierGroupsEditorProps {
  tenantSlug: string
  productId: string
  canEdit: boolean
  mode?: 'edit' | 'readOnly' | 'dormant'
}

type PendingAction =
  | { kind: 'unlink'; groupId: string; name: string }
  | { kind: 'deleteGroup'; groupId: string; name: string; sharedCount: number }
  | { kind: 'deleteOption'; modifierId: string; name: string; sharedCount: number }
  | { kind: 'saveGroup'; name: string; sharedCount: number }

function confirmTexts(
  translate: (k: string, p?: Record<string, string | number>) => string,
  p: PendingAction,
): { title: string; description: string; confirmLabel: string } {
  switch (p.kind) {
    case 'unlink':
      return {
        title: translate('admin.modifier.confirmUnlinkTitle', { name: p.name }),
        description: translate('admin.modifier.confirmUnlinkBody'),
        confirmLabel: translate('admin.modifier.confirmUnlinkAction'),
      }
    case 'deleteGroup':
      return {
        title: translate('admin.modifier.confirmDeleteGroupTitle', { name: p.name }),
        description:
          p.sharedCount > 1
            ? translate('admin.modifier.confirmDeleteGroupBodyShared', { count: p.sharedCount })
            : translate('admin.modifier.confirmDeleteGroupBody'),
        confirmLabel: translate('admin.modifier.confirmDeleteGroupAction'),
      }
    case 'deleteOption':
      return {
        title: translate('admin.modifier.confirmDeleteOptionTitle', { name: p.name }),
        description:
          p.sharedCount > 1
            ? translate('admin.modifier.confirmDeleteOptionBodyShared', { count: p.sharedCount })
            : translate('admin.modifier.confirmDeleteOptionBody'),
        confirmLabel: translate('admin.modifier.confirmDeleteOptionAction'),
      }
    case 'saveGroup':
      return {
        title: translate('admin.modifier.confirmSharedSaveTitle', { count: p.sharedCount }),
        description: translate('admin.modifier.confirmSharedSaveBody', {
          name: p.name,
          count: p.sharedCount,
        }),
        confirmLabel: translate('admin.modifier.confirmSharedSaveAction'),
      }
  }
}

export function ModifierGroupsEditor({
  tenantSlug,
  productId,
  canEdit,
  mode = 'edit',
}: ModifierGroupsEditorProps) {
  const { t } = useTranslation()
  const translate = t as (k: string, p?: Record<string, string | number>) => string
  const effectiveCanEdit = mode === 'edit' && canEdit
  const canUnlinkOnly = mode === 'dormant' && canEdit
  const { locale } = useLang()
  const toast = useToast()
  const queryClient = useQueryClient()

  const { data: linkedGroups = [] } = useQuery(
    productModifierGroupsQueryOptions(tenantSlug, productId),
  )
  const { data: allGroups = [] } = useQuery(modifierGroupsQueryOptions(tenantSlug))

  const [selectedGroupId, setSelectedGroupId] = useState('')
  const [groupDialogOpen, setGroupDialogOpen] = useState(false)
  const [editingGroup, setEditingGroup] = useState<ProductModifierGroupView | null>(null)
  const [groupName, setGroupName] = useState('')
  const [selectionType, setSelectionType] = useState<ModifierSelectionType>('MULTI')
  const [minSelectStr, setMinSelectStr] = useState('0')
  const [maxSelectStr, setMaxSelectStr] = useState('')
  const [groupActive, setGroupActive] = useState(true)

  const [groupDirty, setGroupDirty] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)

  const nameMissing = !groupName.trim()
  const minText = minSelectStr.trim() || '0'
  const maxText = maxSelectStr.trim()
  const minNotInt = !/^\d+$/.test(minText)
  const minTooHigh = selectionType === 'SINGLE' && Number(minText) > 1
  const maxInvalid =
    maxText !== '' && (!/^\d+$/.test(maxText) || (!minNotInt && Number(maxText) < Number(minText)))
  const issues: FormIssue<'name' | 'min' | 'max'>[] = []
  if (nameMissing) issues.push({ field: 'name', focusId: 'mod-grp-name' })
  if (minNotInt || minTooHigh) issues.push({ field: 'min', focusId: 'mod-grp-min' })
  if (maxInvalid) issues.push({ field: 'max', focusId: 'mod-grp-max' })
  const form = useFormIssues(issues)
  const nameError = form.has('name')
    ? t('validation.fieldRequired', { field: t('admin.modifier.groupNameLabel') })
    : undefined
  const minError = form.has('min')
    ? t(minNotInt ? 'admin.modifier.selectNotInteger' : 'admin.modifier.singleMinInvalid')
    : undefined
  const maxError = form.has('max')
    ? t(/^\d+$/.test(maxText) ? 'admin.modifier.maxBelowMin' : 'admin.modifier.selectNotInteger')
    : undefined

  const [modDialogOpen, setModDialogOpen] = useState(false)
  const [modDialogGroupId, setModDialogGroupId] = useState('')
  const [editingMod, setEditingMod] = useState<ModifierView | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [bulkGroup, setBulkGroup] = useState<{ id: string; name: string } | null>(null)
  const [outletTarget, setOutletTarget] = useState<{ mod: ModifierView; linkedProductCount: number } | null>(null)

  const unlinkedGroups = useMemo(() => {
    const linkedSet = new Set(linkedGroups.map((g) => g.modifierGroupId))
    return allGroups.filter((g) => !linkedSet.has(g.id))
  }, [allGroups, linkedGroups])

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: qk.productModifierGroups(tenantSlug, productId) })
    queryClient.invalidateQueries({ queryKey: qk.modifierGroups(tenantSlug) })
    queryClient.invalidateQueries({ queryKey: qk.productDetail(tenantSlug, productId) })
  }

  const linkMut = useMutation({
    retry: 0,
    mutationFn: (groupId: string) =>
      linkModifierGroupProductFn({
        data: {
          modifierGroupId: groupId,
          productId,
          sortOrder: linkedGroups.length,
        },
      }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      setSelectedGroupId('')
      invalidateAll()
      toast.show({ tone: 'success', message: t('admin.modifier.linked') })
    },
    onError: (err) => setErrorMsg(err.message),
  })

  const unlinkMut = useMutation({
    retry: 0,
    mutationFn: (groupId: string) =>
      unlinkModifierGroupProductFn({ data: { modifierGroupId: groupId, productId } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      invalidateAll()
      toast.show({ tone: 'success', message: t('admin.modifier.unlinked') })
    },
    onError: (err) => setErrorMsg(err.message),
    onSettled: () => setPending(null),
  })

  const saveGroupMut = useMutation({
    retry: 0,
    mutationFn: async () => {
      const minSelect = Number(minText)
      const maxSelect = maxText === '' ? null : Number(maxText)

      if (editingGroup) {
        return updateModifierGroupFn({
          data: {
            id: editingGroup.modifierGroupId,
            name: groupName.trim(),
            selectionType,
            minSelect,
            maxSelect,
            isActive: groupActive,
          },
        })
      }
      const created = await createModifierGroupFn({
        data: {
          name: groupName.trim(),
          selectionType,
          minSelect,
          maxSelect,
          isActive: groupActive,
        },
      })
      if (!created.ok) return created
      const linked = await linkModifierGroupProductFn({
        data: {
          modifierGroupId: created.data.id,
          productId,
          sortOrder: linkedGroups.length,
        },
      })
      return linked
    },
    onSuccess: (res) => {
      if (!res.ok) {
        setDialogError(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      setGroupDialogOpen(false)
      invalidateAll()
      toast.show({ tone: 'success', message: t('admin.modifier.saved') })
    },
    onError: (err) => setDialogError(err.message),
    onSettled: () => setPending(null),
  })

  const deleteGroupMut = useMutation({
    retry: 0,
    mutationFn: (id: string) => deleteModifierGroupFn({ data: { id } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      invalidateAll()
      toast.show({ tone: 'success', message: t('admin.modifier.deleted') })
    },
    onError: (err) => setErrorMsg(err.message),
    onSettled: () => setPending(null),
  })

  const deleteModMut = useMutation({
    retry: 0,
    mutationFn: (id: string) => deleteModifierFn({ data: { id } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(translate(res.errorKey, res.errorParams))
        return
      }
      setErrorMsg(null)
      invalidateAll()
      toast.show({ tone: 'success', message: t('admin.modifier.deleted') })
    },
    onError: (err) => setErrorMsg(err.message),
    onSettled: () => setPending(null),
  })

  const resetGroupDialog = () => {
    form.reset()
    setGroupDirty(false)
    setDialogError(null)
  }

  const openNewGroupDialog = () => {
    setEditingGroup(null)
    setGroupName('')
    setSelectionType('MULTI')
    setMinSelectStr('0')
    setMaxSelectStr('')
    setGroupActive(true)
    resetGroupDialog()
    setGroupDialogOpen(true)
  }

  const openEditGroupDialog = (g: ProductModifierGroupView) => {
    setEditingGroup(g)
    setGroupName(g.name)
    setSelectionType(g.selectionType)
    setMinSelectStr(String(g.minSelect))
    setMaxSelectStr(g.maxSelect === null ? '' : String(g.maxSelect))
    setGroupActive(g.isActive)
    resetGroupDialog()
    setGroupDialogOpen(true)
  }

  const hasIngredientOption = linkedGroups.some(
    (g) => g.isActive && g.modifiers.some((m) => m.isActive && m.ingredients.length > 0),
  )
  const noRecipeSkuCount = linkedGroups[0]?.productSkusWithoutRecipe ?? 0
  const showNoRecipeWarning = mode === 'edit' && hasIngredientOption && noRecipeSkuCount > 0

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-h3 font-semibold text-ink">{t('admin.modifier.title')}</h2>
          <p className="text-body text-ink-soft">{t('admin.modifier.subtitle')}</p>
        </div>

        {effectiveCanEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-64">
              <Select
                size="md"
                ariaLabel={t('admin.modifier.linkLabel')}
                placeholder={t('admin.modifier.selectGroup')}
                value={selectedGroupId}
                onValueChange={setSelectedGroupId}
                disabled={unlinkedGroups.length === 0}
                options={unlinkedGroups.map((g) => ({
                  value: g.id,
                  label: `${g.name} (${translate(`admin.modifier.selection${g.selectionType}`)})`,
                }))}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={!selectedGroupId}
              loading={linkMut.isPending}
              onClick={() => selectedGroupId && linkMut.mutate(selectedGroupId)}
            >
              {t('admin.modifier.linkButton')}
            </Button>
            <Button type="button" onClick={openNewGroupDialog}>
              <Plus className="size-4" aria-hidden="true" />
              <span>{t('admin.modifier.newGroupButton')}</span>
            </Button>
          </div>
        ) : null}
      </div>

      {mode === 'dormant' ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-control border border-info-line bg-info-soft p-3 text-body-sm text-info-ink"
        >
          <span>{t('admin.modifier.dormantBanner')}</span>
        </div>
      ) : null}

      {errorMsg ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      {showNoRecipeWarning ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-sm border border-warning-line bg-warning-soft p-3 text-body-sm text-warning-ink"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.modifier.noRecipeWarning', { count: noRecipeSkuCount })}</span>
        </div>
      ) : null}

      {linkedGroups.length === 0 ? (
        <EmptyState
          icon={<Utensils className="size-6" aria-hidden="true" />}
          title={t('admin.modifier.emptyLinkedTitle')}
          description={t('admin.modifier.emptyLinkedDesc')}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {linkedGroups.map((group) => (
            <ModifierGroupCard
              key={group.modifierGroupId}
              group={group}
              mode={mode}
              canEdit={effectiveCanEdit}
              canUnlinkOnly={canUnlinkOnly}
              locale={locale}
              onAddOption={() => {
                setModDialogGroupId(group.modifierGroupId)
                setEditingMod(null)
                setModDialogOpen(true)
              }}
              onEditGroup={() => openEditGroupDialog(group)}
              onBulkLink={() => setBulkGroup({ id: group.modifierGroupId, name: group.name })}
              onUnlink={() =>
                setPending({ kind: 'unlink', groupId: group.modifierGroupId, name: group.name })
              }
              onDeleteGroup={() =>
                setPending({
                  kind: 'deleteGroup',
                  groupId: group.modifierGroupId,
                  name: group.name,
                  sharedCount: group.linkedProductCount,
                })
              }
              onEditOption={(mod) => {
                setModDialogGroupId(group.modifierGroupId)
                setEditingMod(mod)
                setModDialogOpen(true)
              }}
              onEditOutlets={(mod) =>
                setOutletTarget({ mod, linkedProductCount: group.linkedProductCount })
              }
              onDeleteOption={(id) =>
                setPending({
                  kind: 'deleteOption',
                  modifierId: id,
                  name: group.modifiers.find((m) => m.id === id)?.name ?? '',
                  sharedCount: group.linkedProductCount,
                })
              }
            />
          ))}
        </div>
      )}

      <ModifierGroupDialog
        open={groupDialogOpen}
        onOpenChange={setGroupDialogOpen}
        editing={editingGroup !== null}
        dirty={groupDirty}
        onDirty={() => setGroupDirty(true)}
        error={dialogError}
        name={groupName}
        onNameChange={setGroupName}
        selectionType={selectionType}
        onSelectionTypeChange={setSelectionType}
        minSelect={minSelectStr}
        onMinSelectChange={setMinSelectStr}
        maxSelect={maxSelectStr}
        onMaxSelectChange={setMaxSelectStr}
        active={groupActive}
        onActiveChange={setGroupActive}
        nameError={nameError}
        minError={minError}
        maxError={maxError}
        saving={saveGroupMut.isPending}
        onSubmit={() => {
          setDialogError(null)
          if (!form.guard()) return
          const shared = editingGroup?.linkedProductCount ?? 0
          if (editingGroup && shared > 1) {
            setPending({ kind: 'saveGroup', name: editingGroup.name, sharedCount: shared })
            return
          }
          saveGroupMut.mutate()
        }}
      />

      <ModifierDialog
        open={modDialogOpen}
        onOpenChange={setModDialogOpen}
        tenantSlug={tenantSlug}
        productId={productId}
        groupId={modDialogGroupId}
        editing={editingMod}
        selectionType={
          linkedGroups.find((g) => g.modifierGroupId === modDialogGroupId)?.selectionType ?? 'MULTI'
        }
        sharedProductCount={
          linkedGroups.find((g) => g.modifierGroupId === modDialogGroupId)?.linkedProductCount ?? 0
        }
        groupName={linkedGroups.find((g) => g.modifierGroupId === modDialogGroupId)?.name ?? ''}
      />

      <ModifierOutletDialog
        open={outletTarget !== null}
        onOpenChange={(o) => {
          if (!o) setOutletTarget(null)
        }}
        tenantSlug={tenantSlug}
        productId={productId}
        modifier={outletTarget?.mod ?? null}
        linkedProductCount={outletTarget?.linkedProductCount ?? 0}
      />

      <ModifierBulkLinkDialog
        open={bulkGroup !== null}
        onOpenChange={(o) => {
          if (!o) setBulkGroup(null)
        }}
        tenantSlug={tenantSlug}
        productId={productId}
        groupId={bulkGroup?.id ?? ''}
        groupName={bulkGroup?.name ?? ''}
      />

      <ModifierConfirmDialog
        open={pending !== null}
        title={pending ? confirmTexts(translate, pending).title : ''}
        description={pending ? confirmTexts(translate, pending).description : ''}
        confirmLabel={pending ? confirmTexts(translate, pending).confirmLabel : ''}
        loading={
          unlinkMut.isPending ||
          deleteGroupMut.isPending ||
          deleteModMut.isPending ||
          saveGroupMut.isPending
        }
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (!pending) return
          if (pending.kind === 'unlink') unlinkMut.mutate(pending.groupId)
          else if (pending.kind === 'deleteGroup') deleteGroupMut.mutate(pending.groupId)
          else if (pending.kind === 'saveGroup') saveGroupMut.mutate()
          else deleteModMut.mutate(pending.modifierId)
        }}
      />
    </div>
  )
}
