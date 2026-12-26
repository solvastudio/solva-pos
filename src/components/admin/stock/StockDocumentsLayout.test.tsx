// @vitest-environment jsdom
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeLocale } from '~/i18n'
import type { PermissionCode } from '~/modules/identity/shared'
import { renderWithRouter } from '../../../../tests/helpers/render-with-router'
import { StockDocumentsLayout } from './StockDocumentsLayout'
import { useStockDocsNav } from './stock-docs-context'

const perms = (...codes: string[]) => codes as PermissionCode[]
const EVERY = perms('inventory.manage', 'inventory.cost_adjust', 'inventory.stock_adjust')
const DOCS = '/acme/admin/stock/documents'

beforeEach(async () => {
  await changeLocale('en-US')
})

afterEach(() => {
  cleanup()
})

async function renderAt(path: string, permissions: PermissionCode[]) {
  await renderWithRouter(<StockDocumentsLayout permissions={permissions} />, { url: `${DOCS}/${path}` })
}

/** Accessible names of the tabs inside the switcher called `name`. */
function tabNames(name: string) {
  return within(screen.getByRole('navigation', { name }))
    .getAllByRole('link')
    .map((link) => link.textContent)
}

function BlockingPage() {
  const nav = useStockDocsNav()
  return (
    <button type="button" onClick={() => nav?.showStocktakeBlock('STO-1')}>
      block
    </button>
  )
}

/**
 * Like `renderAt`, with a real page route inside the layout: a page that reports a stocktake block, and
 * an optional loader to keep a navigation pending.
 */
async function renderWithPage(permissions: PermissionCode[], loader?: (pathname: string) => unknown) {
  const root = createRootRoute({ component: Outlet })
  const tenant = createRoute({
    getParentRoute: () => root,
    path: '$tenant',
    beforeLoad: () => ({ tenantStatus: 'active' as const, tenant: { id: 'tenant-1', slug: 'acme', name: 'Acme' } }),
    component: Outlet,
  })
  const layout = createRoute({
    getParentRoute: () => tenant,
    path: 'admin/stock/documents',
    component: () => <StockDocumentsLayout permissions={permissions} />,
  })
  const page = createRoute({
    getParentRoute: () => layout,
    path: '$',
    loader: ({ location }) => loader?.(location.pathname),
    component: BlockingPage,
  })
  const router = createRouter({
    routeTree: root.addChildren([tenant.addChildren([layout.addChildren([page])])]),
    history: createMemoryHistory({ initialEntries: [`${DOCS}/receipts`] }),
  })
  await router.load()
  render(<RouterProvider router={router as never} />)
  await screen.findByRole('button', { name: 'block' })
  return router
}

async function renderBlocked(permissions: PermissionCode[]) {
  await renderWithPage(permissions)
  fireEvent.click(screen.getByRole('button', { name: 'block' }))
}

describe('StockDocumentsLayout', () => {
  it('links the stocktake banner to Opname only for a member who may open it', async () => {
    await renderBlocked(perms('inventory.manage'))
    expect(screen.getByRole('link', { name: 'Open stocktake' })).toBeTruthy()
    cleanup()
    await renderBlocked(perms('inventory.cost_adjust'))
    expect(screen.getByRole('alert').textContent).toContain('STO-1')
    expect(screen.queryByRole('link', { name: 'Open stocktake' })).toBeNull()
  })

  it('shows only GR adjustments and Purchase returns for a cost adjuster', async () => {
    await renderAt('gr-adjustments', perms('inventory.cost_adjust'))
    expect(tabNames('Procurement')).toEqual(['GR adjustments', 'Purchase returns'])
    expect(screen.getByRole('link', { name: 'GR adjustments' }).getAttribute('aria-current')).toBe('page')
  })

  it('shows only the pages of the current menu', async () => {
    await renderAt('receipts', EVERY)
    expect(tabNames('Procurement')).toEqual(['Goods receipt', 'GR adjustments', 'Purchase returns', 'Suppliers'])
  })

  it('names the switcher after its menu', async () => {
    await renderAt('transfers', EVERY)
    expect(tabNames('Stock control')).toEqual(['Stock adjustments', 'Transfers', 'Stocktake'])
    cleanup()
    await renderAt('production-orders', EVERY)
    expect(tabNames('Production')).toEqual(['Production output', 'Production recipes'])
  })

  it('hides the switcher when the menu has only one page the caller may open', async () => {
    await renderAt('stock-adjustments', perms('inventory.stock_adjust'))
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('keeps the tabs of the page on screen while the page of another menu loads', async () => {
    let finishLoading = () => {}
    const loading = new Promise<void>((resolve) => {
      finishLoading = resolve
    })
    const router = await renderWithPage(EVERY, (pathname) => (pathname.endsWith('/transfers') ? loading : undefined))
    router.history.push(`${DOCS}/transfers`)
    await waitFor(() => expect(router.state.location.pathname).toBe(`${DOCS}/transfers`))
    expect(tabNames('Procurement')).toContain('Goods receipt')
    finishLoading()
    expect(await screen.findByRole('navigation', { name: 'Stock control' })).toBeTruthy()
  })

  it('hides the switcher on a form page', async () => {
    await renderAt('receipts/new', perms('inventory.manage'))
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('carries the date range, and nothing else, to the tabs that filter by date', async () => {
    await renderAt('receipts?from=2026-12-01&to=2026-12-15&status=POSTED', EVERY)
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href')
    expect(href('Purchase returns')).toBe(`${DOCS}/purchase-returns?from=2026-12-01&to=2026-12-15`)
    expect(href('Suppliers')).toBe(`${DOCS}/suppliers`)
  })
})
