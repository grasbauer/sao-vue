/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ordering support for the optional custom.js/custom.css deployment hooks.

export function prioritizeCustomStyle(document: Document): HTMLLinkElement | null {
  const style = document.querySelector<HTMLLinkElement>('link[data-sao-custom-style]')
  if (style) document.head.appendChild(style)
  return style
}

export function customizationHooks(document: Document): {
  script: HTMLScriptElement | null
  style: HTMLLinkElement | null
} {
  return {
    script: document.querySelector<HTMLScriptElement>('script[data-sao-custom-script]'),
    style: document.querySelector<HTMLLinkElement>('link[data-sao-custom-style]'),
  }
}
