/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/common.js (focus helpers) and sao/src/view/form.js (set_cursor).

const FOCUSABLE_TAGS = new Set(['input', 'select', 'textarea'])

export function isElementVisible(element: Element): boolean {
  let current: Element | null = element
  while (current) {
    if (current instanceof HTMLElement) {
      if (current.hidden) return false
      if (current.style.display === 'none' || current.style.visibility === 'hidden') return false
      if (current.classList.contains('empty')) return false
      if (current.classList.contains('tab-pane') && !current.classList.contains('active')) return false
      if (current.classList.contains('collapse') && !current.classList.contains('in')) return false
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const computed = window.getComputedStyle(current)
        if (computed.display === 'none' || computed.visibility === 'hidden') return false
      }
    }
    current = current.parentElement
  }
  return true
}

export function getFocusChain(root: Element): HTMLElement[] {
  const elements = Array.from(root.querySelectorAll<HTMLElement>('input,select,textarea'))
  elements.sort((a, b) => {
    const aHas = a.hasAttribute('tabindex')
    const bHas = b.hasAttribute('tabindex')
    if (aHas && bHas) {
      return Number.parseInt(a.getAttribute('tabindex') || '0', 10)
        - Number.parseInt(b.getAttribute('tabindex') || '0', 10)
    }
    if (aHas) return -1
    if (bHas) return 1
    return 0
  })
  return elements
}

function isReadonlyControl(element: HTMLElement): boolean {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    return element.readOnly || element.disabled
  }
  if (element instanceof HTMLSelectElement) {
    return element.disabled
  }
  return false
}

export function findFocusableChild(element: Element): HTMLElement | null {
  if (!isElementVisible(element)) return null
  if (
    element instanceof HTMLElement
    && FOCUSABLE_TAGS.has(element.tagName.toLowerCase())
    && !isReadonlyControl(element)
  ) {
    return element
  }
  for (const child of getFocusChain(element)) {
    const focusable = findFocusableChild(child)
    if (focusable) return focusable
  }
  return null
}

export function findFirstFocusWidget(
  ancestor: Element,
  widgets: readonly Element[],
): Element | null {
  if (widgets.length === 0) return null
  if (widgets.length === 1) return widgets[0]
  const children = getFocusChain(ancestor)
  for (const child of children) {
    const commons = widgets.filter(widget => child.contains(widget) || widget.contains(child))
    if (commons.length > 0) {
      if (commons.length === 1) return commons[0]
      if (commons.length < widgets.length) {
        return findFirstFocusWidget(child, commons)
      }
      return commons[0]
    }
  }
  return widgets[0]
}

export function focusElement(target: Element): void {
  const control = target.matches('input,select,textarea')
    ? target
    : target.querySelector('input,select,textarea') ?? target
  if (control instanceof HTMLElement && typeof control.focus === 'function') {
    control.focus()
  }
}
