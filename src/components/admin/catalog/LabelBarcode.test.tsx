// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LabelBarcode } from './LabelBarcode'

describe('LabelBarcode', () => {
  it('renders SVG bar rects and digits for valid EAN-13', () => {
    const { container } = render(<LabelBarcode barcode="5901234123457" />)
    const svg = container.querySelector('svg')
    expect(svg).toBeTruthy()
    expect(svg!.querySelectorAll('rect').length).toBeGreaterThan(0)
    expect(screen.getByText('5901234123457')).toBeTruthy()
  })

  it('renders text only without SVG for non-EAN barcodes', () => {
    const { container } = render(<LabelBarcode barcode="ABC-123" />)
    expect(container.querySelector('svg')).toBeNull()
    expect(screen.getByText('ABC-123')).toBeTruthy()
  })
})
