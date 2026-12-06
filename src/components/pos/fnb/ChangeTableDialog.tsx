import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Dialog } from '~/components/ui/Dialog'

export interface ChangeTableOption {
  id: string
  code: string
  area?: string | null
}

export interface ChangeTableDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tables: readonly ChangeTableOption[]
  currentTableId: string | undefined
  onSelect: (tableId: string) => void
}

export function ChangeTableDialog({
  open,
  onOpenChange,
  tables,
  currentTableId,
  onSelect,
}: ChangeTableDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('pos.bill.changeTableTitle')} size="sm">
      <div className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto">
        {tables.map((tbl) => (
          <Button
            key={tbl.id}
            type="button"
            variant={tbl.id === currentTableId ? 'primary' : 'secondary'}
            size="md"
            onClick={() => {
              onOpenChange(false)
              if (tbl.id === currentTableId) return
              onSelect(tbl.id)
            }}
          >
            {tbl.code}{tbl.area ? ` — ${tbl.area}` : ''}
          </Button>
        ))}
      </div>
    </Dialog>
  )
}
