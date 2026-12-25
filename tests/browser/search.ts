import { createApp, h } from 'vue'
import { Group, Model } from '../../src/data'
import { createRpcTransport } from '../../src/protocol/transport'
import { SearchBookmarks } from '../../src/search/bookmarks'
import { SearchController } from '../../src/search/controller'
import SearchPanel from '../../src/search/SearchPanel.vue'
import type { SearchPage } from '../../src/search/controller'
import '../../src/shell/theme.css'

const context = { language: 'en', date_format: '%d/%m/%Y' }
const rpc = createRpcTransport({ database: 'search-fixture', baseUrl: location.origin, context: () => context })
const model = new Model('fixture.item', { ...rpc, context })
const controller = new SearchController(new Group(model), {
  fields: {
    name: { string: 'Name', type: 'char' },
    done: { string: 'Done', type: 'boolean' },
    quantity: { string: 'Quantity', type: 'integer' },
    date: { string: 'Date', type: 'date' },
    timestamp: { string: 'Timestamp', type: 'datetime', format: '"%H:%M:%S"' },
    time: { string: 'Time', type: 'time', format: '"%H:%M:%S"' },
    state: { string: 'State', type: 'selection', selection: [['open', 'Open'], ['closed', 'Closed']] },
  },
  tabs: [{ label: 'All items', domain: [], count: true },
    { label: 'Open items', domain: [['state', '=', 'open']], count: true }],
  limit: 2,
  canShowInactive: true,
})
const bookmarks = new SearchBookmarks(rpc)

createApp({
  render: () => h('main', [
    h(SearchPanel, { controller, bookmarks }, {
      default: ({ page }: { page: SearchPage }) =>
        h('output', { 'data-testid': 'screen-results' }, page.ids.join(', ')),
    }),
  ]),
}).mount('#app')
