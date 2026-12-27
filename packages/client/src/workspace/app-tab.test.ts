import { describe, expect, it } from 'vitest'
import { ClientAppWorkspaceTab } from './app-tab'

describe('client app workspace tabs', () => {
  it('compare by app id and remount on reload without a record toolbar', async () => {
    const tab = new ClientAppWorkspaceTab({ app: 'inventory', name: 'Inventur' })

    expect(tab.toolbar).toBe(false)
    expect(tab.compare({ app: 'inventory' })).toBe(true)
    expect(tab.compare({ app: 'other' })).toBe(false)
    expect(tab.state.commands).toMatchObject({ reload: true, close: true, save: false, new_: false })

    const version = tab.renderVersion
    await tab.runCommand('reload')
    expect(tab.renderVersion).toBe(version + 1)
  })
})
