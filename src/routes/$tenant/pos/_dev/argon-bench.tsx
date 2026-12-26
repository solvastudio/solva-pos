import { useState } from 'react'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'

// OWASP Password Storage Cheat Sheet: equivalent Argon2id minimum configurations (memory in KiB).
const PROFILES = [
  { memorySize: 19_456, iterations: 2 },
  { memorySize: 12_288, iterations: 3 },
  { memorySize: 9_216, iterations: 4 },
  { memorySize: 7_168, iterations: 5 },
  // Heaviest on memory, so it runs last: a failure here must not cost the other results.
  { memorySize: 47_104, iterations: 1 },
] as const

const RUNS = 20

function sampleRow(profile: (typeof PROFILES)[number]) {
  return {
    device_salt: '_-7dzLuqmYh3ZlVEMyIRAA',
    kdf_algo: 'ARGON2ID' as const,
    kdf_params: { ...profile, parallelism: 1, hashLength: 32 },
    kdf_salt: 'ABEiM0RVZneImaq7zN3u_w',
  }
}

interface ProfileResult {
  readonly memorySize: number
  readonly iterations: number
  readonly p50: number
  readonly p95: number
}

export const Route = createFileRoute('/$tenant/pos/_dev/argon-bench')({
  ssr: false,
  beforeLoad: () => {
    if (!import.meta.env.DEV && !import.meta.env.VITE_E2E) {
      throw notFound()
    }
  },
  component: ArgonBenchRouteComponent,
})

function ArgonBenchRouteComponent() {
  const { t } = useTranslation()
  const [running, setRunning] = useState(false)
  const [doneCount, setDoneCount] = useState(0)
  const [results, setResults] = useState<readonly ProfileResult[]>([])

  async function handleRun() {
    setRunning(true)
    setDoneCount(0)
    setResults([])

    try {
      const { computePinHash } = await import('~/pos/session/pin-kdf')
      let done = 0
      for (const profile of PROFILES) {
        const timings: number[] = []
        for (let i = 0; i < RUNS; i += 1) {
          const t0 = performance.now()
          await computePinHash('482719', sampleRow(profile))
          timings.push(Math.round(performance.now() - t0))
          done += 1
          setDoneCount(done)
        }
        timings.sort((a, b) => a - b)
        const p50 = timings[Math.floor(timings.length * 0.5)] ?? 0
        const p95 = timings[Math.min(timings.length - 1, Math.ceil(timings.length * 0.95) - 1)] ?? 0
        setResults((prev) => [...prev, { ...profile, p50, p95 }])
      }
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="mx-auto max-w-xl p-6">
      <Card className="flex flex-col gap-4 p-6">
        <h1 className="text-h2 font-semibold text-ink">{t('pos.argonBench.title')}</h1>
        <p className="text-body-sm text-ink-soft">{t('pos.argonBench.subtitle')}</p>

        <div>
          <Button variant="primary" size="md" loading={running} onClick={() => void handleRun()}>
            {running
              ? t('pos.argonBench.running', { done: doneCount })
              : t('pos.argonBench.run')}
          </Button>
        </div>

        {results.map((r) => (
          <div key={r.memorySize} className="rounded-control border border-line bg-surface-subtle p-4 text-body">
            <p className="text-caption text-ink-muted">
              {t('pos.argonBench.params', { mem: r.memorySize, iter: r.iterations, par: 1 })}
            </p>
            <p className="font-semibold text-ink">{t('pos.argonBench.p50', { ms: r.p50 })}</p>
            <p className="text-ink-soft">{t('pos.argonBench.p95', { ms: r.p95 })}</p>
          </div>
        ))}
      </Card>
    </div>
  )
}
