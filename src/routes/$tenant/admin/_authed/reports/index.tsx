import { createFileRoute } from '@tanstack/react-router'
import { reportsIndexRedirect } from '~/lib/admin-nav/guard'

// Parent URL of the report pages: forward to the first report the member may open.
export const Route = createFileRoute('/$tenant/admin/_authed/reports/')({
  beforeLoad: reportsIndexRedirect,
})
