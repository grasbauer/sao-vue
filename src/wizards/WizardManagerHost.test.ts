// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { DataSession } from '../data'
import type { RpcValue } from '../protocol/codec'
import { WizardManager } from './manager'
import WizardManagerHost from './WizardManagerHost.vue'

describe('WizardManagerHost', () => {
  it('renders a dialog wizard added after the host is mounted', async () => {
    const session: DataSession = {
      context: {},
      call: vi.fn(() => new Promise<RpcValue>(() => undefined)),
    }
    const manager = new WizardManager(session)
    const wrapper = mount(WizardManagerHost, {
      props: { manager },
      global: {
        stubs: {
          WizardDialog: { template: '<div class="wizard-dialog-stub" />' },
        },
      },
    })

    expect(wrapper.findAll('.wizard-dialog-stub')).toHaveLength(0)
    manager.create({
      action: 'test.wizard',
      data: {},
      context: {},
      window: false,
      name: 'Test Wizard',
    })
    await nextTick()

    expect(wrapper.findAll('.wizard-dialog-stub')).toHaveLength(1)
    wrapper.unmount()
  })
})
