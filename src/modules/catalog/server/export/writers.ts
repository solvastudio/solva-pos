import type { CsvKind } from '../../shared'
import { availabilityRowWriter } from './availability-export'
import { catalogRowWriter } from './catalog-export'
import { priceRowWriter } from './price-export'
import { recipeRowWriter } from './recipe-export'
import type { ExportRowWriter } from './types'
import { uomRowWriter } from './uom-export'

/** Row writers registered for all five CSV kinds. */
export const EXPORT_WRITERS: Record<CsvKind, ExportRowWriter> = {
  catalog: catalogRowWriter,
  uom: uomRowWriter,
  price: priceRowWriter,
  availability: availabilityRowWriter,
  recipe: recipeRowWriter,
}
