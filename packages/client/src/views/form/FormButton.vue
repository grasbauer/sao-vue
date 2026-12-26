<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, ref, watch } from 'vue'
import type { DataRecord } from '@sao-vue/sdk'
import type { ScreenButton } from '../../screens/view'
import type { FormNode } from '../schema'
import { useFormContext } from './context'
import { accesskey } from './layout'
import { evaluateButtonState, resolveIconUrl } from './state'

const props = defineProps<{
  node: FormNode
  widgetClasses?: readonly string[]
  help?: string
}>()

const { controller, ports } = useFormContext()

const pendingDisabled = ref(false)
const clickUsers = ref<string[]>([])
const resolvedIcon = ref<string | undefined>(undefined)

const label = computed(() =>
  typeof props.node.attributes.string === 'string' ? props.node.attributes.string : '',
)
const name = computed(() =>
  typeof props.node.attributes.name === 'string' ? props.node.attributes.name : '',
)
const keyHint = computed(() => accesskey(label.value))
const hasRule = computed(() => Boolean(props.node.attributes.rule))

const state = computed(() => {
  void controller.revision
  return evaluateButtonState(props.node.attributes, controller.record)
})

const disabled = computed(() => pendingDisabled.value || state.value.disabled)
const destructive = computed(() =>
  state.value.icon === 'tryton-cancel' || state.value.icon === 'tryton-delete'
  || name.value === 'cancel' || name.value === 'delete',
)

const badgeTitle = computed(() => {
  if (!clickUsers.value.length) return ''
  const gettext = ports.gettext ?? (msg => msg)
  return gettext('By: ') + clickUsers.value.join(gettext(', '))
})

let iconSeq = 0
watch(
  () => state.value.icon,
  async icon => {
    const seq = ++iconSeq
    if (!icon) {
      resolvedIcon.value = undefined
      return
    }
    const url = ports.getIconUrl ? await ports.getIconUrl(icon) : resolveIconUrl(icon)
    if (seq === iconSeq) resolvedIcon.value = url
  },
  { immediate: true },
)

let clickSeq = 0
watch(
  () => [controller.record, controller.revision] as const,
  async ([record]) => {
    pendingDisabled.value = false
    if (!hasRule.value || !record || !name.value) {
      clickUsers.value = []
      return
    }
    const seq = ++clickSeq
    const fetcher = ports.getButtonClicks
      ? ports.getButtonClicks(record, name.value)
      : typeof (record as DataRecord).getButtonClicks === 'function'
        ? (record as DataRecord).getButtonClicks(name.value)
        : Promise.resolve(undefined)
    const clicks = await fetcher
    if (seq !== clickSeq) return
    if (clicks && typeof clicks === 'object' && !Array.isArray(clicks)) {
      clickUsers.value = Object.values(clicks).map(v => String(v))
    } else if (Array.isArray(clicks)) {
      clickUsers.value = clicks.map(v => String(v))
    } else {
      clickUsers.value = []
    }
  },
  { immediate: true },
)

async function onClick() {
  if (disabled.value) return
  pendingDisabled.value = true
  const button: ScreenButton = {
    name: name.value,
    type: typeof props.node.attributes.type === 'string' ? props.node.attributes.type : undefined,
    states: props.node.attributes.states,
    change: props.node.attributes.change,
    confirm: typeof props.node.attributes.confirm === 'string' ? props.node.attributes.confirm : undefined,
  }
  if (ports.executeButton) {
    await ports.executeButton(button)
  } else if (controller.screen.executeButton) {
    await controller.screen.executeButton(button)
  }
}
</script>

<template>
  <button
    v-show="!state.invisible"
    type="button"
    class="sao-button btn btn-horizontal btn-default form-button"
    :class="[widgetClasses, { 'form-button--destructive': destructive }]"
    :name="name"
    :title="help || label"
    :accesskey="keyHint"
    :disabled="disabled"
    @click="onClick"
  >
    <img
      v-if="resolvedIcon"
      class="icon"
      :src="resolvedIcon"
      alt=""
      aria-hidden="true"
    >
    <span>{{ label }}</span>
    <span
      v-if="hasRule"
      class="badge"
      :title="badgeTitle"
    >{{ clickUsers.length || '' }}</span>
  </button>
</template>
