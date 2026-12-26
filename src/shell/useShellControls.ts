import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'

export function useShellControls() {
  const compact = ref(false)
  const phone = ref(false)
  const sidebarOpen = ref(true)
  const drawerOpen = ref(false)
  const menuOpen = computed({
    get: () => compact.value ? drawerOpen.value : sidebarOpen.value,
    set: open => { (compact.value ? drawerOpen : sidebarOpen).value = open },
  })
  const menuCollapsed = computed(() => !compact.value && !menuOpen.value)
  const searchToggle = ref<HTMLButtonElement>()
  const searchEntry = ref<HTMLInputElement>()
  const searchOpen = ref(false)
  const help = ref<HTMLDialogElement>()
  const showAccessKeys = ref(false)

  async function toggleSearch(open = !searchOpen.value) {
    searchOpen.value = phone.value && open
    if (open) {
      if (menuCollapsed.value) openMenu()
      closeMenu()
    }
    await nextTick()
    if (open) searchEntry.value?.focus()
    else if (searchToggle.value?.getClientRects().length) searchToggle.value.focus()
  }

  function openHelp() {
    help.value?.showModal()
  }

  function closeMenu() {
    if (compact.value) menuOpen.value = false
  }

  function openMenu() {
    menuOpen.value = true
  }

  function onShortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || event.repeat || event.isComposing || help.value?.open
      || event.altKey || event.metaKey || event.shiftKey) return
    const target = event.target
    if (target instanceof HTMLElement
      && (target.isContentEditable || target.closest('input, textarea, select'))) return
    if (event.ctrlKey && event.key.toLowerCase() === 'k' && (searchEntry.value || searchToggle.value)) {
      event.preventDefault()
      void toggleSearch(true)
    } else if (event.key === 'F1') {
      event.preventDefault()
      if (event.ctrlKey) showAccessKeys.value = !showAccessKeys.value
      else openHelp()
    }
  }

  let breakpoint: MediaQueryList
  let phoneBreakpoint: MediaQueryList
  function updateBreakpoint() {
    if (compact.value && !breakpoint.matches) drawerOpen.value = false
    if (phone.value && !phoneBreakpoint.matches) searchOpen.value = false
    compact.value = breakpoint.matches
    phone.value = phoneBreakpoint.matches
  }

  onMounted(() => {
    breakpoint = window.matchMedia('(max-width: 991px)')
    phoneBreakpoint = window.matchMedia('(max-width: 767px)')
    updateBreakpoint()
    breakpoint.addEventListener('change', updateBreakpoint)
    phoneBreakpoint.addEventListener('change', updateBreakpoint)
    window.addEventListener('keydown', onShortcut)
  })
  onUnmounted(() => {
    breakpoint.removeEventListener('change', updateBreakpoint)
    phoneBreakpoint.removeEventListener('change', updateBreakpoint)
    window.removeEventListener('keydown', onShortcut)
  })

  return {
    compact, phone, help, menuCollapsed, menuOpen, openHelp, closeMenu, openMenu,
    searchEntry, searchOpen, searchToggle, showAccessKeys, toggleSearch,
  }
}
