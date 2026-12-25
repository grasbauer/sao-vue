<script setup lang="ts">
import './shell/theme.css'
import type { Locale } from './i18n/locale'

defineProps<{ locale?: Locale }>()
</script>

<template>
  <div class="sao-app">
    <slot />
  </div>
</template>
