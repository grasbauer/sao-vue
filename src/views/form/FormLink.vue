<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, ref, watch } from 'vue'
import type { DataRecord } from '../../data'
import type { Domain } from '../../domain'
import type { RpcObject, RpcValue } from '../../protocol/codec'
import type { FormNode } from '../schema'
import { useFormContext } from './context'
import { accesskey } from './layout'
import {
  decodeLinkDomains,
  evaluateStateWidgetInvisible,
  formatLinkCount,
  resolveIconUrl,
} from './state'
import type { LinkActionValue } from './state'

const props = defineProps<{
  node: FormNode
  widgetClasses?: readonly string[]
  help?: string
}>()

const { controller, ports } = useFormContext()

const actionName = ref('')
const badges = ref<{ readonly label?: string; readonly count: number | string }[]>([])
const totalBadge = computed(() => badges.value.find(badge => badge.label === undefined))
const emptyHidden = ref(false)
const resolvedIcon = ref<string | undefined>(undefined)

const actionId = computed(() =>
  Number.parseInt(String(props.node.attributes.id ?? props.node.attributes.name ?? ''), 10),
)
const name = computed(() =>
  typeof props.node.attributes.name === 'string' ? props.node.attributes.name : '',
)
const keyHint = computed(() => accesskey(actionName.value))

const baseInvisible = computed(() => {
  void controller.revision
  const record = controller.record
  if (!record || record.id < 0) return true
  return evaluateStateWidgetInvisible(props.node.attributes, record)
})

const invisible = computed(() => baseInvisible.value || emptyHidden.value)

let iconSeq = 0
watch(
  () => props.node.attributes.icon,
  async icon => {
    const seq = ++iconSeq
    if (typeof icon !== 'string' || !icon) {
      resolvedIcon.value = undefined
      return
    }
    const url = ports.getIconUrl ? await ports.getIconUrl(icon) : resolveIconUrl(icon)
    if (seq === iconSeq) resolvedIcon.value = url
  },
  { immediate: true },
)

let loadSeq = 0
watch(
  () => [controller.record, controller.displayVersion, baseInvisible.value] as const,
  async ([record, , isHidden]) => {
    const seq = ++loadSeq
    if (isHidden || !record || record.id < 0 || !Number.isFinite(actionId.value)) {
      emptyHidden.value = false
      badges.value = []
      return
    }

    const id = actionId.value
    const context = record.getContext()
    let action: LinkActionValue
    try {
      if (ports.loadAction) {
        action = await ports.loadAction(id, context)
      } else {
        action = await record.model.session.call({
          method: 'model.ir.action.get_action_value',
          params: [id],
          context,
        }) as unknown as LinkActionValue
      }
    } catch {
      return
    }
    if (seq !== loadSeq) return

    actionName.value = action.name
    const { domain, tabDomains } = decodeLinkDomains(action, record)
    const linksCounts = (record as DataRecord).linksCounts

    const applyCounts = (counts: (number | string)[]) => {
      if (seq !== loadSeq) return
      if (tabDomains.length) {
        badges.value = tabDomains.map(([tabName], i) => ({
          label: tabName,
          count: counts[i] ?? 0,
        }))
      } else {
        badges.value = [{ count: counts[0] ?? 0 }]
      }
      if (props.node.attributes.empty === 'hide') {
        const hasNonZero = counts.some(count => count !== 0 && count !== '0')
        emptyHidden.value = !hasNonZero
        controller.setLinkVisibility(props.node, hasNonZero)
      } else {
        emptyHidden.value = false
      }
    }

    if (linksCounts && Object.hasOwn(linksCounts, id)) {
      applyCounts(linksCounts[id])
      return
    }

    const counter: (number | string)[] = tabDomains.length
      ? tabDomains.map(() => 0)
      : [0]

    const fetchCount = async (queryDomain: Domain): Promise<number> => {
      if (ports.searchCount) {
        return ports.searchCount(action.res_model, queryDomain, context)
      }
      return await record.model.session.call({
        method: `model.${action.res_model}.search_count`,
        params: [queryDomain as unknown as RpcValue, 0, 100],
        context,
      }) as number
    }

    if (tabDomains.length) {
      await Promise.all(tabDomains.map(async ([, tabDomain], idx) => {
        const count = await fetchCount(['AND', domain, tabDomain] as unknown as Domain)
        if (seq !== loadSeq) return
        counter[idx] = formatLinkCount(count)
      }))
      if (seq !== loadSeq) return
      if (linksCounts) linksCounts[id] = counter
      applyCounts(counter)
    } else {
      const count = await fetchCount(domain)
      if (seq !== loadSeq) return
      counter[0] = formatLinkCount(count)
      if (linksCounts) linksCounts[id] = counter
      applyCounts(counter)
    }
  },
  { immediate: true },
)

async function onClick() {
  const record = controller.record
  if (!record || record.id < 0 || !Number.isFinite(actionId.value)) return
  const context: RpcObject = record.getContext()
  await ports.executeAction?.(
    actionId.value,
    { model: record.model.name, id: record.id, ids: [record.id] },
    context,
  )
}
</script>

<template>
  <button
    v-show="!invisible"
    type="button"
    class="form-link btn btn-link"
    :class="widgetClasses"
    :name="name"
    :title="help || actionName"
    :accesskey="keyHint"
    @click="onClick"
  >
    <span class="form-link__label">
      <span class="form-link__heading">
        <img
          v-if="resolvedIcon"
          class="icon"
          :src="resolvedIcon"
          alt=""
          aria-hidden="true"
        >
        <span class="form-link__name">{{ actionName }}</span>
        <template v-if="totalBadge">
          {{ ' ' }}<span
            class="badge"
            :class="{ 'badge--zero': totalBadge.count === 0 }"
          >{{ totalBadge.count }}</span>
        </template>
      </span>
      <template
        v-for="(badge, idx) in badges"
        :key="idx"
      >
        <template v-if="badge.label !== undefined">
          <br>{{ badge.label }} <span
            class="badge"
            :class="{ 'badge--zero': badge.count === 0 }"
          >{{ badge.count }}</span>
        </template>
      </template>
    </span>
  </button>
</template>
