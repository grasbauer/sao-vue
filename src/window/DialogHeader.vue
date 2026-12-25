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
  <header
    class="sao-dialog-sheet__header"
    :class="[
      { 'sao-dialog-header': escapeLabel },
      tone && `sao-dialog-header--${tone}`,
    ]"
  >
    <div class="sao-dialog-header__copy">
      <p
        v-if="breadcrumb"
        class="sao-dialog-breadcrumb"
      >
        {{ breadcrumb }}
      </p>
      <h2 :id="titleId">
        {{ title }}
      </h2>
    </div>
    <kbd
      v-if="escapeLabel"
      class="sao-dialog-esc-hint"
      aria-hidden="true"
    >{{ escapeLabel }}</kbd>
    <button
      v-if="closeLabel"
      class="sao-dialog-sheet__close"
      type="button"
      :aria-label="closeLabel"
      @click="$emit('close')"
    >
      ×
    </button>
  </header>
</template>
