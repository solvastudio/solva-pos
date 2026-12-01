import { useState } from 'react'
import { tenantHref } from '~/lib/tenancy/tenant-href'

/** Signs the member out of this tenant's back-office session and returns to its login page. */
export function useAdminSignOut(slug: string) {
  const [signingOut, setSigningOut] = useState(false)

  async function signOut() {
    setSigningOut(true)
    try {
      await fetch(tenantHref(slug, '/admin/api/auth/sign-out'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    } finally {
      window.location.assign(tenantHref(slug, '/admin/login'))
    }
  }

  return { signingOut, signOut }
}
