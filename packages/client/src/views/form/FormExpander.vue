<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'
import type { FormNode } from '../schema'
import { useFormContext } from './context'
import FormContainer from './FormContainer.vue'

const props = defineProps<{
  node: Extract<FormNode, { type: 'group' }>
  widgetClasses?: readonly string[]
  help?: string
}>()

const { controller } = useFormContext()

const rootRef = useTemplateRef('rootRef')
const uid = useId()
const headingId = `${controller.idPrefix}-exp-head-${uid}`
const bodyId = `${controller.idPrefix}-exp-body-${uid}`

const expanded = computed(() => controller.isExpanded(props.node))
const visible = computed(() => controller.isNodeVisible(props.node))
const title = computed(() =>
  typeof props.node.attributes.string === 'string' ? props.node.attributes.string : '',
)

let unregister: (() => void) | undefined
onMounted(() => {
  unregister = controller.registerExpander({
    node: props.node,
    isExpanded: () => controller.isExpanded(props.node),
    setExpanded: value => controller.setExpanded(props.node, value),
    getElement: () => rootRef.value,
  })
})

onBeforeUnmount(() => {
  unregister?.()
})

function toggle() {
  controller.setExpanded(props.node, !expanded.value)
}
</script>

<template>
  <div
    v-show="visible"
    ref="rootRef"
    class="panel panel-default form-group-expandable"
    :class="widgetClasses"
    :title="help"
  >
    <div
      :id="headingId"
      class="panel-heading"
    >
      <label class="panel-title">
        <button
          type="button"
          class="panel-toggle"
          :aria-expanded="expanded"
          :aria-controls="bodyId"
          @click="toggle"
        >
          <span>{{ title }}</span>
          <span
            class="caret"
            aria-hidden="true"
          />
        </button>
      </label>
    </div>
    <div
      :id="bodyId"
      class="panel-collapse collapse"
      :class="{ in: expanded }"
      :aria-labelledby="headingId"
    >
      <div class="panel-body">
        <FormContainer
          :columns="node.columns"
          :children="node.children"
        />
      </div>
    </div>
  </div>
</template>
