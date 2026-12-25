<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, ref } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { FormActionPorts } from '../views/form'
import type { WidgetRendererRegistry } from '../views/registry'
import type { WizardManager } from './manager'
import WizardDialog from './WizardDialog.vue'

const props = withDefaults(defineProps<{
  manager: WizardManager
  locale?: Locale
  widgets?: WidgetRendererRegistry
  formPorts?: FormActionPorts
}>(), {
  locale: () => english,
  widgets: () => ({}),
  formPorts: () => ({}),
})

const revision = ref(0)
const unsubscribe = props.manager.subscribe(() => {
  revision.value += 1
})
onBeforeUnmount(unsubscribe)

const dialogs = computed(() => {
  void revision.value
  return props.manager.dialogs
})
</script>

<template>
  <WizardDialog
    v-for="dialog in dialogs"
    :key="dialog.hostId"
    :controller="dialog"
    :locale="locale"
    :widgets="widgets"
    :form-ports="formPorts"
  />
</template>
