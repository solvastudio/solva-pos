import { useTranslation } from 'react-i18next'

/** `t` for keys only known at run time (server error keys, keys built from an enum). */
export function useTranslate() {
  const { t } = useTranslation()
  return t as (key: string, params?: Readonly<Record<string, string | number>>) => string
}
