<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { ref, watch } from 'vue'
import type { DataRecord } from '@sao-vue/sdk'
import type { TreeAffix, TreeSymbol } from './columns'
import type { AffixState } from './columns'

const props = defineProps<{
  affix: TreeAffix | TreeSymbol
  record: DataRecord
  revision: number
}>()

const state = ref<AffixState | null>(null)

async function render() {
  state.value = await props.affix.render(props.record)
}

watch(() => [props.record, props.revision], render, { immediate: true })
</script>

<template>
  <span
    v-if="state && !state.invisible"
    class="column-affix"
  >
    <a
      v-if="state.kind === 'link'"
      :href="state.href"
      target="_blank"
      rel="noreferrer noopener"
      @click.stop
    >
      <img
        v-if="state.icon"
        :src="state.icon"
        :class="state.border ? `img-${state.border}` : undefined"
        :style="state.color ? { backgroundColor: state.color } : undefined"
        alt=""
      >
      <template v-else>{{ state.text }}</template>
    </a>
    <img
      v-else-if="state.icon"
      :src="state.icon"
      :class="state.border ? `img-${state.border}` : undefined"
      :style="state.color ? { backgroundColor: state.color } : undefined"
      alt=""
    >
    <template v-else>{{ state.text }}</template>
  </span>
</template>

<style scoped>
img.img-circle {
  border-radius: 50%;
  object-fit: cover;
}

img.img-rounded {
  border-radius: 0.35rem;
  object-fit: cover;
}
</style>
