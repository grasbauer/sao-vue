/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/common.js rich text helpers.

export interface RichTextCommandSpec {
  readonly icon: string
  readonly command: string
  readonly label: string
}

export interface RichTextSelectionSpec {
  readonly heading: string
  readonly options: readonly (string | number)[]
  readonly command: string
}

export function richTextAlignmentCommands(rtl: boolean): readonly RichTextCommandSpec[] {
  return [
    {
      icon: 'align-left',
      command: rtl ? 'justifyRight' : 'justifyLeft',
      label: rtl ? 'Justify Right' : 'Justify Left',
    },
    {
      icon: 'align-center',
      command: 'justifyCenter',
      label: 'Justify Center',
    },
    {
      icon: 'align-right',
      command: rtl ? 'justifyLeft' : 'justifyRight',
      label: rtl ? 'Justify Left' : 'Justify Right',
    },
    {
      icon: 'align-justify',
      command: 'justifyFull',
      label: 'Justify Full',
    },
  ]
}

export const richTextStyleCommands: readonly RichTextCommandSpec[] = [
  { icon: 'bold', command: 'bold', label: 'Bold' },
  { icon: 'italic', command: 'italic', label: 'Italic' },
  { icon: 'underline', command: 'underline', label: 'Underline' },
]

export const richTextSelections: readonly RichTextSelectionSpec[] = [
  {
    heading: 'Font',
    options: ['Normal', 'Serif', 'Sans', 'Monospace'],
    command: 'fontname',
  },
  {
    heading: 'Size',
    options: [1, 2, 3, 4, 5, 6, 7],
    command: 'fontsize',
  },
]

export function normalizeRichText(html: string, rtl = false): string {
  const container = document.createElement('div')
  container.innerHTML = html
  for (const element of Array.from(container.querySelectorAll('div'))) {
    const align = element.style.textAlign
    if (align) {
      element.setAttribute('align', align.split('-').pop() ?? align)
      element.style.textAlign = ''
    }
    if (element.getAttribute('align') === 'start') {
      element.setAttribute('align', rtl ? 'right' : 'left')
    }
  }
  for (const element of Array.from(container.querySelectorAll('font[face]'))) {
    element.setAttribute('face', (element.getAttribute('face') ?? '').toLowerCase())
  }
  return container.innerHTML
}
