<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, ref } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import CsvDialog from './CsvDialog.vue'
import type { CsvDialogs } from './dialogs'

const props = withDefaults(defineProps<{
  dialogs: CsvDialogs
  locale?: Locale
}>(), {
  locale: () => english,
})

const revision = ref(0)
const unsubscribe = props.dialogs.subscribe(() => {
  revision.value += 1
})
onBeforeUnmount(unsubscribe)

const active = computed(() => {
  void revision.value
  return props.dialogs.active
})
</script>

<template>
  <CsvDialog
    v-if="active"
    :key="active.id"
    :controller="active"
    :locale="locale"
    @closed="dialogs.close(active)"
  />
</template>
