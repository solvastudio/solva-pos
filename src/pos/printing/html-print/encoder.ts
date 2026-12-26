import { renderNodeLines } from '../layout'
import type { ReceiptDoc } from '../receipt-doc'

/** Printed lines with their weight, so bold lines survive browser printing as they do on ESC/POS. */
function printedLines(doc: ReceiptDoc, columns: 32 | 48): { text: string; bold: boolean }[] {
  return doc.flatMap((node) => {
    const bold = (node.t === 'text' || node.t === 'row') && Boolean(node.bold)
    return renderNodeLines(node, columns).map((text) => ({ text, bold }))
  })
}

/** A standalone document in a monospace `<div id="receipt">`, sized with `@page` for 58mm or 80mm paper. */
export function renderReceiptHtmlString(doc: ReceiptDoc, widthMm: 58 | 80): string {
  const columns: 32 | 48 = widthMm === 80 ? 48 : 32
  const text = printedLines(doc, columns)
    .map((line) => {
      const escaped = line.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      return line.bold ? `<b>${escaped}</b>` : escaped
    })
    .join('\n')
  const sizeCss = widthMm === 80 ? '80mm' : '58mm'
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page{size:${sizeCss} auto;margin:0}body{margin:0;padding:2mm;font-family:monospace;font-size:12px;line-height:1.25}pre{margin:0;white-space:pre}</style></head><body><div id="receipt"><pre>${text}</pre></div></body></html>`
}
