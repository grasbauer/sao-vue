/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */

export function unwrapParenthesizedLabel(label: string): string {
  if (!label.startsWith('(') || !label.endsWith(')')) return label

  let pairs = 0
  while (label[pairs] === '(') pairs++

  let depth = 0
  for (let index = 0; index < label.length; index++) {
    if (label[index] === '(') {
      depth++
    } else if (label[index] === ')') {
      depth--
      if (depth < 0) return label
      if (depth < pairs && index !== label.length - depth - 1) pairs = depth
    }
  }
  return depth === 0 && pairs ? label.slice(pairs, -pairs) : label
}
