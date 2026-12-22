export type {
  CommitImportResult,
  EntityDiffCounts,
  ImportBarcodeRemoval,
  ImportErrorFile,
  ImportErrorFileRow,
  ImportErrorGroup,
  ImportErrorParams,
  ImportKind,
  ImportReport,
  ImportRowErrorCode,
  ImportRowProblem,
  ImportSyncWarning,
  RowError,
} from '../../shared'

export const MAX_REPORTED_ROW_ERRORS = 200

export interface ImportPreviewOptions {
  /** Create internal barcodes for units that have none (BR-CAT-062). */
  generateBarcodes?: boolean
}
