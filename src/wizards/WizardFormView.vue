<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { FormActionPorts } from '../views/form'
import type { WidgetRendererRegistry } from '../views/registry'
import WizardContent from './WizardContent.vue'
import type { WizardFormController } from './wizard'

withDefaults(defineProps<{
  controller: WizardFormController
  locale?: Locale
  widgets?: WidgetRendererRegistry
  formPorts?: FormActionPorts
}>(), {
  locale: () => english,
  widgets: () => ({}),
  formPorts: () => ({}),
})
</script>

<template>
  <div class="sao-wizard-form-host">
    <WizardContent
      :controller="controller"
      :locale="locale"
      :widgets="widgets"
      :form-ports="formPorts"
    />
  </div>
</template>
