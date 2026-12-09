import { createFileRoute } from '@tanstack/react-router'
import { stockDocumentsIndexRedirect } from '~/lib/admin-nav/guard'

// Parent URL of the document pages: forward to the first type the member may open.
export const Route = createFileRoute('/$tenant/admin/_authed/stock/documents/')({
  beforeLoad: stockDocumentsIndexRedirect,
})
