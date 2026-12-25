<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { onBeforeUnmount, shallowRef } from 'vue'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import EmailDialog from './EmailDialog.vue'
import type { EmailComposeController } from './controller'
import type { EmailDialogs } from './dialogs'

const props = withDefaults(defineProps<{
  dialogs: EmailDialogs
  locale?: Locale
}>(), { locale: () => english })

const active = shallowRef(props.dialogs.active)
const unsubscribe = props.dialogs.subscribe(() => {
  active.value = props.dialogs.active
})
onBeforeUnmount(unsubscribe)

function finish(controller: EmailComposeController | null): void {
  if (controller) props.dialogs.finish(controller)
}
</script>

<template>
  <EmailDialog
    v-if="active"
    :key="active.instanceId"
    :controller="active"
    :locale="locale"
    @closed="finish(active)"
  />
</template>
