import { createFileRoute } from '@tanstack/react-router'
import { handleCatalogExport } from '~/server/catalog-export-handler'

export const Route = createFileRoute('/$tenant/admin/api/catalog-export')({
  server: {
    handlers: {
      GET: ({ request, params }) => handleCatalogExport(request, params.tenant),
    },
  },
})
