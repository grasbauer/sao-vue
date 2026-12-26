// @vitest-environment jsdom

import { mount } from '@vue/test-utils'
import { expect, test } from 'vitest'
import App from './App.vue'

test('renders the application slot', () => {
  const app = mount(App, { slots: { default: '<h1>Sao Vue</h1>' } })
  expect(app.get('.sao-app h1').text()).toBe('Sao Vue')
  app.unmount()
})
