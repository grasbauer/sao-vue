<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import './window.css'

defineProps<{
  title: string
  titleId?: string
  breadcrumb?: string
  tone?: 'warning' | 'danger'
  escapeLabel?: string
  closeLabel?: string
}>()
defineEmits<{ close: [] }>()
</script>

<template>
  <header :data-tone="tone">
    <div>
      <p v-if="breadcrumb">
        {{ breadcrumb }}
      </p>
      <h2 :id="titleId">
        {{ title }}
      </h2>
    </div>
    <kbd
      v-if="escapeLabel"
      aria-hidden="true"
    >{{ escapeLabel }}</kbd>
    <button
      v-if="closeLabel"
      type="button"
      :aria-label="closeLabel"
      @click="$emit('close')"
    >
      ×
    </button>
  </header>
</template>
