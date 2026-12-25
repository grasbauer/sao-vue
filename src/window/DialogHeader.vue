<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
defineProps<{
  title: string
  titleId?: string
  breadcrumb?: string
  tone?: 'warning' | 'danger'
  escapeLabel: string
}>()
</script>

<template>
  <header
    class="sao-dialog-header"
    :class="tone && `sao-dialog-header--${tone}`"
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
      class="sao-dialog-esc-hint"
      aria-hidden="true"
    >{{ escapeLabel }}</kbd>
  </header>
</template>
