import { expect, test } from '@playwright/test'

const action = 'graph_open:1:1,2:{"company":3}'

test('all four graph types render the pinned dataset and dispatch graph_open clicks', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 2000 })
  await page.goto('/tests/browser/graph.html')

  for (const type of ['vbar', 'hbar', 'line', 'pie']) {
    await expect(page.locator(`#${type} svg`)).toBeVisible()
  }

  async function clickShape(type: string, selector: string, index = 0, expected = action) {
    const shape = page.locator(`#${type} ${selector}`).nth(index)
    const box = await shape.boundingBox()
    expect(box).not.toBeNull()
    if (!box) throw new Error(`Missing ${type} shape`)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.getByTestId('event-log')).toHaveText(expected)
  }

  await expect(page.locator('#vbar .bb-bar')).toHaveCount(2)
  await clickShape('vbar', '.bb-bar')

  await expect(page.locator('#hbar .bb-bar')).toHaveCount(2)
  await clickShape('hbar', '.bb-bar')

  await expect(page.locator('#line .bb-circle')).toHaveCount(2)
  await clickShape('line', '.bb-circle')

  await expect(page.locator('#pie .bb-arc')).toHaveCount(2)
  await clickShape('pie', '.bb-arc')

  await page.locator('#pie .bb-legend-item').first().click()
  await expect(page.locator('#pie .bb-legend-item').first()).toHaveClass(/bb-legend-item-hidden/)
  await expect(page.locator('#pie .bb-arc:visible')).toHaveCount(1)
  const visibleSlice = page.locator('#pie .bb-arc:visible').first()
  // SVG hit-test geometry differs across browsers; dispatch on the resolved visible slice.
  await visibleSlice.evaluate(element => element.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  await expect(page.getByTestId('event-log')).toHaveText('graph_open:3:3:{"company":3}')
  await page.locator('#pie .bb-legend-item').first().click()

  await expect(page.locator('#category svg')).toBeVisible()
  await expect(page.locator('#category .bb-bar')).toHaveCount(2)
  await clickShape('category', '.bb-bar', 1, 'graph_open:2:2,3:{"company":3}')
})

test('the data table lists the chart values and drills down from the keyboard', async ({ page }) => {
  await page.goto('/tests/browser/graph.html')
  const graph = page.locator('#vbar')
  await expect(graph.getByText('Click a bar to open the matching records.')).toBeVisible()
  await expect(graph.getByRole('table')).toHaveCount(0)

  await graph.getByRole('switch', { name: 'Data table' }).check()
  await expect(graph.getByRole('row')).toHaveText([/Date\s*Amount/, /01\/01\/2024\s*15/, /02\/01\/2024\s*7/])

  await graph.getByRole('button', { name: '01/01/2024' }).press('Enter')
  await expect(page.getByTestId('event-log')).toHaveText(action)
})
