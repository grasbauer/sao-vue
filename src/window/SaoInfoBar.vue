<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { onBeforeUnmount, shallowRef } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { InfoBar } from './InfoBar'
import './window.css'

const props = withDefaults(defineProps<{
  infoBar: InfoBar
  locale?: Locale
}>(), { locale: () => english })

const messages = shallowRef([...props.infoBar.messages])
const unsubscribe = props.infoBar.subscribe(() => {
  messages.value = [...props.infoBar.messages]
})
onBeforeUnmount(unsubscribe)
</script>

<template>
  <div class="sao-infobar">
    <div
      v-for="entry in messages"
      :key="entry.key"
      class="sao-alert"
      :class="`sao-alert--${entry.type}`"
      role="alert"
    >
      <button
        type="button"
        class="sao-alert__close"
        :aria-label="locale.gettext('Close')"
        :title="locale.gettext('Close')"
        @click="infoBar.dismiss(entry)"
      >
        <span aria-hidden="true">&times;</span>
      </button>
      <span class="sao-alert__message">{{ entry.message }}</span>
    </div>
  </div>
</template>
