import { createApp, h, ref } from 'vue'
import { loadLocale } from '../../src/i18n/locale'
import SaoShell from '../../src/shell/SaoShell.vue'
import SaoIcon from '../../src/shell/SaoIcon.vue'

const locale = await loadLocale(new URLSearchParams(location.search).get('lang') ?? 'en')
const query = ref('')
createApp({
  render: () => h(SaoShell, {
    locale,
    searchable: true,
    onSearch: (value: string) => { query.value = value },
  }, {
    menu: () => h('a', { href: '#workspace', accesskey: 'm' }, 'Records'),
    default: () => h('section', { id: 'workspace' }, [
      h('h2', 'Workspace'),
      h(SaoIcon, { name: 'tryton-arrow-right', label: 'Forward', mirror: true }),
      h('output', { dir: 'auto' }, query.value),
    ]),
  }),
}).mount('#app')
