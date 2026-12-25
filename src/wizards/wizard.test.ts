// @vitest-environment jsdom

/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { describe, expect, it, vi } from 'vitest'
import type { DataSession } from '../data'
import type { RpcRequest } from '../protocol/transport'
import type { RpcValue } from '../protocol/codec'
import { RpcError } from '../protocol/errors'
import { Workspace } from '../workspace/tabs'
import { WizardManager } from './manager'
import { WizardDialogController, WizardFormController } from './wizard'
import type { WizardAttributes, WizardExecuteResult, WizardViewResult } from './wizard'

interface WizardRpcFixture {
  readonly session: DataSession
  readonly calls: RpcRequest[]
  readonly execute: ReturnType<typeof vi.fn>
  readonly delete_: ReturnType<typeof vi.fn>
}

function fieldsView(state: string, viewId = 41, model = 'test.wizard') {
  return {
    type: 'form',
    view_id: viewId,
    model,
    arch: '<form><field name="name"/><field name="code"/></form>',
    fields: {
      name: { name: 'name', type: 'char', string: 'Name', required: true },
      code: { name: 'code', type: 'char', string: 'Code' },
    },
  }
}

function viewResult(state: string, viewId = 41, buttons = [
  { state: 'end', icon: 'tryton-cancel', default: false, validate: false, string: 'Cancel' },
  { state: 'next', icon: 'tryton-forward', default: true, validate: true, string: 'Next' },
]): WizardExecuteResult {
  return {
    view: {
      fields_view: fieldsView(state, viewId),
      defaults: { name: 'Default', code: 'D1' },
      values: { code: 'V1' },
      buttons,
      state,
    } as WizardViewResult,
    actions: [],
  }
}

function wizardRpc(first: WizardExecuteResult, responses: WizardExecuteResult[] = [], deleteResult?: RpcValue): WizardRpcFixture {
  const calls: RpcRequest[] = []
  const queue = [first, ...responses]
  const execute = vi.fn(() => queue.length ? queue.shift() : {})
  const delete_ = vi.fn(() => deleteResult)
  const call = vi.fn(async (request: RpcRequest) => {
    calls.push(request)
    if (request.method === 'wizard.test.wizard.create') return [77, 'start', 'end']
    if (request.method === 'wizard.test.wizard.execute') return execute()
    if (request.method === 'wizard.test.wizard.delete') return delete_()
    throw new Error(`unexpected RPC: ${request.method}`)
  }) as unknown as DataSession['call']
  return {
    session: {
      context: { language: 'en', company: 1 },
      call,
    },
    calls,
    execute,
    delete_,
  }
}

const attributes: WizardAttributes = {
  action: 'test.wizard',
  data: { action_id: 9, id: 5, ids: [5, 7], model: 'source.model' },
  context: { locale: 'en' },
  window: false,
  name: 'Test Wizard',
}

async function waitForRecord(controller: WizardDialogController | WizardFormController): Promise<void> {
  await vi.waitFor(() => expect(controller.screen?.currentRecord).toBeTruthy())
}

describe('wizard controller', () => {
  it('executes dialog view transitions with upstream context, data and button states', async () => {
    const fixture = wizardRpc(viewResult('start', 41), [viewResult('confirm', 42)])
    const controller = new WizardDialogController(fixture.session, 'Test Wizard')
    const completion = controller.run(attributes)

    await waitForRecord(controller)
    const firstScreen = controller.screen
    expect(controller.state).toBe('start')
    expect(controller.screenState).toBe('start')
    expect(controller.waitingResponse).toBe(true)
    expect(fixture.calls[0]).toEqual(expect.objectContaining({
      method: 'wizard.test.wizard.create',
      params: [],
    }))
    expect(fixture.calls[1]).toEqual(expect.objectContaining({
      method: 'wizard.test.wizard.execute',
      params: [77, {}, 'start'],
      context: expect.objectContaining({
        active_id: 5,
        active_ids: [5, 7],
        active_model: 'source.model',
        action_id: 9,
        locale: 'en',
      }),
    }))
    expect(controller.screen?.currentRecord?.get()).toEqual(expect.objectContaining({
      name: 'Default',
      code: 'V1',
    }))
    expect(controller.states.next.string).toBe('Next')

    await controller.screen?.currentRecord?.set({ name: 'Edited' })
    await controller.response(controller.states.next)

    expect(controller.screen).not.toBe(firstScreen)
    expect(controller.state).toBe('next')
    expect(controller.screenState).toBe('confirm')
    expect(fixture.execute).toHaveBeenCalledTimes(2)
    expect(fixture.calls[2]).toEqual(expect.objectContaining({
      method: 'wizard.test.wizard.execute',
      params: [77, {
        start: expect.objectContaining({ name: 'Edited', code: 'V1' }),
      }, 'next'],
    }))

    await controller.response(controller.states.end)
    await completion
  })

  it('keeps the transition when validation fails and explains the invalid record', async () => {
    const fixture = wizardRpc(viewResult('start'))
    const controller = new WizardDialogController(fixture.session, 'Test Wizard')
    const completion = controller.run(attributes)
    await waitForRecord(controller)

    await controller.screen?.currentRecord?.set({ name: '' })
    await controller.response(controller.states.next)

    expect(fixture.execute).toHaveBeenCalledTimes(1)
    expect(controller.state).toBe('start')
    expect(controller.waitingResponse).toBe(false)
    expect(controller.infoBar.messages).toHaveLength(1)
    expect(controller.infoBar.messages[0]?.message).toContain('Name')

    await controller.response(controller.states.end)
    await completion
  })

  it('reports a rejected transition and restores the previous state', async () => {
    const fixture = wizardRpc(viewResult('start'))
    const controller = new WizardDialogController(fixture.session, 'Test Wizard')
    const completion = controller.run(attributes)
    await waitForRecord(controller)

    fixture.execute.mockImplementationOnce(() => {
      throw new RpcError({ kind: 'user-error', message: 'Step rejected', description: 'Server details', domain: undefined })
    })
    await controller.response(controller.states.next)

    expect(controller.state).toBe('start')
    expect(controller.processing).toBe(false)
    expect(controller.infoBar.messages).toEqual([
      expect.objectContaining({ message: 'Step rejected', kind: 'error' }),
    ])

    fixture.execute.mockImplementationOnce(() => viewResult('start'))
    await controller.response(controller.states.end)
    await completion
  })

  it('starts all follow-up actions and keeps the new state when one fails', async () => {
    const confirm = viewResult('confirm', 42)
    const withActions: WizardExecuteResult = {
      ...confirm,
      actions: [
        [{ type: 'ir.action.url', url: 'https://example.test/1' }, { source: 'first' }],
        [{ type: 'ir.action.url', url: 'https://example.test/2' }, { source: 'second' }],
      ],
    }
    const fixture = wizardRpc(viewResult('start'), [withActions])
    const actionCalls: unknown[] = []
    const contexts: unknown[] = []
    const controller = new WizardDialogController(fixture.session, 'Test Wizard', {
      executeAction: (action, _data, context) => {
        actionCalls.push(action)
        contexts.push(context)
        if (actionCalls.length === 1) return Promise.reject(new Error('Action failed'))
      },
    })
    const completion = controller.run(attributes)
    await waitForRecord(controller)

    await controller.response(controller.states.next)

    expect(actionCalls).toHaveLength(2)
    expect(contexts[0]).toEqual({ locale: 'en' })
    expect(controller.state).toBe('next')
    expect(controller.processing).toBe(false)
    expect(controller.states.end.forState).toBe('next')
    expect(controller.infoBar.messages.at(-1)).toEqual(expect.objectContaining({
      message: 'Action failed',
      kind: 'error',
    }))

    await controller.response(controller.states.end)
    await completion
  })

  it('cancels a dialog wizard, deletes its server session and reloads the active record', async () => {
    const fixture = wizardRpc(viewResult('start'))
    const reload = vi.fn(async () => undefined)
    const active = {
      model: { name: 'other.model' },
      currentRecord: { id: 99 },
      reload,
    }
    const controller = new WizardDialogController(fixture.session, 'Test Wizard', {
      activeScreen: () => active,
    })
    const completion = controller.run(attributes)
    await waitForRecord(controller)

    await controller.response(controller.states.end)
    await completion

    expect(fixture.delete_).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledWith([99], true)
    expect(controller.destroyed).toBe(true)
  })

  it('forwards an end action to the active screen after reload', async () => {
    const fixture = wizardRpc(viewResult('start'), [], 'reload menu')
    const reload = vi.fn(async () => undefined)
    const clientAction = vi.fn(async () => undefined)
    const active = {
      model: { name: 'source.model' },
      currentRecord: { id: 5 },
      reload,
      clientAction,
    }
    const controller = new WizardDialogController(fixture.session, 'Test Wizard', {
      activeScreen: () => active,
    })
    const completion = controller.run(attributes)
    await waitForRecord(controller)

    controller.requestClose()
    await completion

    expect(reload).toHaveBeenCalledWith([5, 7], true)
    expect(clientAction).toHaveBeenCalledWith('reload menu')
  })

  it('passes configured form action ports to the transition view controller', async () => {
    const fixture = wizardRpc(viewResult('start'))
    const executeButton = vi.fn(async () => undefined)
    const controller = new WizardDialogController(fixture.session, 'Test Wizard', {
      formPorts: { executeButton },
    })
    const completion = controller.run(attributes)
    await waitForRecord(controller)

    expect(controller.screen?.currentViewController).toMatchObject({
      ports: { executeButton },
    })

    await controller.response(controller.states.end)
    await completion
  })

  it('reloads menu data only after a form wizard ends with reload menu', async () => {
    const fixture = wizardRpc(viewResult('start'), [], 'reload menu')
    const closeHost = vi.fn(async () => undefined)
    const reloadContext = vi.fn(async () => undefined)
    const reloadMenu = vi.fn(async () => undefined)
    const controller = new WizardFormController(fixture.session, 'Test Wizard', {
      closeHost,
      reloadContext,
      reloadMenu,
    })
    const completion = controller.run({ ...attributes, window: true })
    await waitForRecord(controller)

    await controller.response(controller.states.end)
    await completion

    expect(reloadContext).toHaveBeenCalledTimes(1)
    expect(reloadMenu).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(closeHost).toHaveBeenCalledWith(controller))
  })
})

describe('wizard manager and workspace tab host', () => {
  it('opens window wizards as workspace tabs and cancellation closes the host at end', async () => {
    const fixture = wizardRpc(viewResult('start'))
    const workspace = new Workspace()
    const manager = new WizardManager(fixture.session, { workspace })
    const created = manager.create({ ...attributes, window: true })

    expect(workspace.tabs).toHaveLength(1)
    expect(created.tab?.name).toBe('Test Wizard')
    await waitForRecord(created.controller as WizardFormController)

    await expect(created.tab?.closeAllowed()).resolves.toBe(false)
    await created.promise

    expect(fixture.delete_).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(workspace.tabs).toHaveLength(0))
  })

  it('routes dialog end actions to the application screen rather than a sibling wizard', async () => {
    const fixture = wizardRpc(viewResult('start'), [viewResult('start')])
    const reload = vi.fn(async () => undefined)
    const active = {
      model: { name: 'other.model' },
      currentRecord: { id: 99 },
      reload,
    }
    const manager = new WizardManager(fixture.session, {
      activeScreen: () => active,
    })
    const first = manager.create(attributes)
    const second = manager.create(attributes)
    await waitForRecord(first.controller as WizardDialogController)
    await waitForRecord(second.controller as WizardDialogController)
    const siblingReload = vi.fn(async () => undefined)
    Object.assign(second.controller.screen!, { reload: siblingReload })

    await first.controller.response(first.controller.states.end)
    await first.promise

    expect(reload).toHaveBeenCalledWith([99], true)
    expect(siblingReload).not.toHaveBeenCalled()

    await second.controller.response(second.controller.states.end)
    await second.promise
  })

  it('tracks dialog wizards only while their completion is pending', async () => {
    const fixture = wizardRpc(viewResult('start'))
    const manager = new WizardManager(fixture.session)
    const created = manager.create(attributes)

    expect(manager.dialogs).toHaveLength(1)
    await waitForRecord(created.controller as WizardDialogController)

    await created.controller.response(created.controller.states.end)
    await created.promise
    await vi.waitFor(() => expect(manager.dialogs).toHaveLength(0))
  })
})
