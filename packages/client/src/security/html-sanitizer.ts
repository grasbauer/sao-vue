/*
Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to
deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

// Ported from Tryton's sao/src/html_sanitizer.js.

const tagWhitelist: Readonly<Record<string, true>> = {
  B: true,
  BODY: true,
  BR: true,
  DIV: true,
  FONT: true,
  I: true,
  U: true,
}

const attributeWhitelist: Readonly<Record<string, true>> = {
  align: true,
  color: true,
  face: true,
  size: true,
}

function unsupportedSandbox(input: string): string {
  console.warn(
    'Your browser do not support sandboxed iframes, unable to sanitize HTML.',
  )
  return input
}

export function sanitizeHtml(value: string): string {
  const input = value.trim()
  if (input === '') return ''
  if (input === '<br>') return ''
  if (typeof document === 'undefined') return input

  const iframe = document.createElement('iframe')
  if (iframe.sandbox === undefined) return unsupportedSandbox(input)
  iframe.setAttribute('sandbox', 'allow-same-origin')
  iframe.style.display = 'none'
  document.body.append(iframe)

  try {
    const documentOrUndefined = iframe.contentDocument ?? iframe.contentWindow?.document
    if (!documentOrUndefined) return unsupportedSandbox(input)
    const iframeDocument = documentOrUndefined
    if (iframeDocument.body === null) iframeDocument.write('<body></body>')
    iframeDocument.body.innerHTML = input

    function makeSanitizedCopy(node: Node): Node {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.cloneNode(true)
      }
      if (node.nodeType === Node.ELEMENT_NODE
        && tagWhitelist[(node as Element).tagName]) {
        const element = node as HTMLElement
        if (element.tagName !== 'BR' && element.innerHTML.trim() === '') {
          return document.createDocumentFragment()
        }

        const copy = iframeDocument.createElement(element.tagName)
        for (const attribute of Array.from(element.attributes)) {
          if (attributeWhitelist[attribute.name]) {
            copy.setAttribute(attribute.name, attribute.value)
          }
        }
        for (const child of Array.from(node.childNodes)) {
          copy.append(makeSanitizedCopy(child))
        }
        return copy
      }

      const fragment = document.createDocumentFragment()
      if ((node as Element).tagName !== 'SCRIPT') {
        fragment.textContent = node.textContent
      }
      return fragment
    }

    const result = makeSanitizedCopy(iframeDocument.body) as HTMLElement
    return result.innerHTML
      .replace(/<br[^>]*>(\S)/g, '<br>\n$1')
      .replace(/div><div/g, 'div>\n<div')
  } finally {
    iframe.remove()
  }
}
