import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '~/hooks/use-translate'
import { Button, Card, EmptyState, Field, Input, Layers, Switch, useToast } from '~/components/ui'
import { clearFeatureFlagFn, setFeatureFlagFn } from '~/functions/catalog/catalog-write.fn'
import { FEATURE_FLAGS, resolveIntParam, type FeatureFlagDefinition } from '~/lib/feature-flags'
import type { FeatureFlagView } from '~/modules/catalog/shared'
import { qk } from '~/queries/keys'

export interface FeatureFlagsPanelProps {
  tenantSlug: string
  flags: readonly FeatureFlagView[]
  registry?: Readonly<Record<string, FeatureFlagDefinition>>
}

type ParseParamsResult = { ok: true; params: Record<string, number> | null } | { ok: false }

export function FeatureFlagsPanel({
  tenantSlug,
  flags,
  registry = FEATURE_FLAGS,
}: FeatureFlagsPanelProps) {
  const { t } = useTranslation()
  const translate = useTranslate()
  const idPrefix = useId()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [paramInputs, setParamInputs] = useState<Record<string, Record<string, string>>>({})
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const flagEntries = Object.entries(registry)
  const storedByKey = new Map(flags.map((f) => [f.flagKey, f]))

  const getParamInput = (key: string, name: string, def: FeatureFlagDefinition, row?: FeatureFlagView) => {
    const typed = paramInputs[key]?.[name]
    if (typed !== undefined) return typed
    return String(resolveIntParam(def, name, row?.params ?? null))
  }

  const parseParams = (key: string, def: FeatureFlagDefinition, row?: FeatureFlagView): ParseParamsResult => {
    if (!def.params) return { ok: true, params: null }
    const out: Record<string, number> = {}
    for (const [name, spec] of Object.entries(def.params)) {
      const raw = getParamInput(key, name, def, row).trim()
      if (!/^\d+$/.test(raw)) return { ok: false }
      const n = Number(raw)
      if (!Number.isInteger(n) || n < spec.min || n > spec.max) return { ok: false }
      out[name] = n
    }
    return { ok: true, params: out }
  }

  const setMut = useMutation({
    retry: 0,
    mutationFn: setFeatureFlagFn,
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(t(res.errorKey as never))
        return
      }
      setErrorMsg(null)
      queryClient.invalidateQueries({ queryKey: qk.featureFlags(tenantSlug) })
      toast.show({ tone: 'success', message: t('admin.features.saved') })
    },
    onError: (err) => setErrorMsg(err.message),
  })

  const clearMut = useMutation({
    retry: 0,
    mutationFn: clearFeatureFlagFn,
    onSuccess: (res) => {
      if (!res.ok) {
        setErrorMsg(t(res.errorKey as never))
        return
      }
      setErrorMsg(null)
      queryClient.invalidateQueries({ queryKey: qk.featureFlags(tenantSlug) })
      toast.show({ tone: 'info', message: t('admin.features.cleared') })
    },
    onError: (err) => setErrorMsg(err.message),
  })

  if (flagEntries.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="size-10" />}
        title={t('admin.features.emptyTitle')}
        description={t('admin.features.emptyDesc')}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-ink-soft">{t('admin.features.syncNotice')}</p>

      {errorMsg ? (
        <p role="alert" className="text-body text-danger-ink">
          {errorMsg}
        </p>
      ) : null}

      <div className="flex flex-col gap-3">
        {flagEntries.map(([key, def]) => {
          const row = storedByKey.get(key)
          const enabled = row ? row.enabled : def.default
          const noteVal = notes[key] ?? row?.note ?? ''
          const paramEntries = def.params ? Object.entries(def.params) : []
          const parsedParams = parseParams(key, def, row)

          return (
            <Card key={key} className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <span className="font-mono text-body font-semibold text-ink">{key}</span>
                  <span className="text-body text-ink-soft">
                    {def.descriptionKey ? translate(def.descriptionKey) : def.description}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Switch
                    label={enabled ? t('common.active') : t('common.inactive')}
                    checked={enabled}
                    disabled={setMut.isPending || clearMut.isPending}
                    onCheckedChange={(checked) =>
                      setMut.mutate({
                        data: {
                          key,
                          enabled: checked,
                          note: noteVal.trim() || null,
                          params: parsedParams.ok ? parsedParams.params : (row?.params ?? null),
                        },
                      })
                    }
                  />
                  {row ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={setMut.isPending || clearMut.isPending}
                      onClick={() => clearMut.mutate({ data: { key } })}
                    >
                      {t('admin.features.resetDefault')}
                    </Button>
                  ) : null}
                </div>
              </div>

              {paramEntries.length > 0 ? (
                <div className="flex flex-wrap items-end gap-3">
                  {paramEntries.map(([name, spec]) => {
                    const val = getParamInput(key, name, def, row)
                    const trimmed = val.trim()
                    const num = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN
                    const valid = Number.isInteger(num) && num >= spec.min && num <= spec.max
                    const inputId = `${idPrefix}-${key}-param-${name}`
                    return (
                      <Field key={name} label={translate(spec.labelKey)} htmlFor={inputId}>
                        <Input
                          id={inputId}
                          inputMode="numeric"
                          className="w-28"
                          value={val}
                          disabled={setMut.isPending || clearMut.isPending}
                          onChange={(e) =>
                            setParamInputs((prev) => ({
                              ...prev,
                              [key]: { ...(prev[key] ?? {}), [name]: e.target.value },
                            }))
                          }
                        />
                        {!valid ? (
                          <p role="alert" className="mt-1 text-caption text-danger-ink">
                            {t('admin.features.err.paramRange', { min: spec.min, max: spec.max })}
                          </p>
                        ) : null}
                      </Field>
                    )
                  })}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={setMut.isPending || clearMut.isPending}
                    onClick={() => {
                      if (!parsedParams.ok) return
                      setMut.mutate({
                        data: { key, enabled, note: noteVal.trim() || null, params: parsedParams.params },
                      })
                    }}
                  >
                    {t('admin.features.saveParams')}
                  </Button>
                </div>
              ) : null}

              <Field label={t('admin.features.noteLabel')} htmlFor={`${idPrefix}-${key}-note`}>
                <Input
                  id={`${idPrefix}-${key}-note`}
                  value={noteVal}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [key]: e.target.value }))}
                  disabled={setMut.isPending || clearMut.isPending}
                />
              </Field>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
