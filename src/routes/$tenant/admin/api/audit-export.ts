import { createFileRoute } from '@tanstack/react-router'
import { handleAuditExport } from '~/server/audit-export-handler'

export const Route = createFileRoute('/$tenant/admin/api/audit-export')({
  server: {
    handlers: {
      GET: ({ request, params }) => handleAuditExport(request, params.tenant),
    },
  },
})
