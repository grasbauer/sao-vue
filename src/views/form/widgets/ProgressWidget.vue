<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.ProgressBar).
import { computed } from 'vue'
import type { DataRecordLike } from '../../../data/types'
import { useFormContext } from '../context'
import { scalarField } from './common'
import type { ScalarWidgetProps } from './common'

interface ProgressAdapter {
  get(record: DataRecordLike): unknown
  getClient(record: DataRecordLike, factor?: number): unknown
}

const props = defineProps<ScalarWidgetProps>()
const { controller, ports } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field) as unknown as ProgressAdapter | undefined)

const value = computed(() => {
  void controller.revision
  void controller.displayVersion
  const raw = adapter.value?.get(props.record)
  const number = Number(raw)
  return Number.isFinite(number) ? number : 0
})

const text = computed(() => {
  void controller.revision
  void controller.displayVersion
  const formatted = adapter.value?.getClient(props.record, 100)
  if (formatted === null || formatted === undefined || formatted === '') return ''
  const pattern = ports.gettext?.('%1%') ?? '%1%'
  return pattern.replace('%1', String(formatted))
})

const percent = computed(() => value.value * 100)

function commit(): void {}
function modified(): boolean {
  return false
}

defineExpose({ commit, modified })
</script>

<template>
  <div class="form-char form-progress progress">
    <div
      class="progress-bar"
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="percent"
      :aria-labelledby="labelId"
      :style="{ width: `${percent}%`, minWidth: '2em' }"
    >
      {{ text }}
    </div>
  </div>
</template>

<style scoped>
.form-progress {
  width: 100%;
  height: 1.25rem;
  overflow: hidden;
  background: var(--sao-menu-surface, #f8f8f8);
  border: 1px solid var(--sao-border, #ddd);
  border-radius: 0.25rem;
}

.progress-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  overflow: hidden;
  color: #fff;
  white-space: nowrap;
  background: var(--sao-primary, #635bff);
  font-size: 0.85rem;
  transition: width 0.3s ease;
}
</style>
