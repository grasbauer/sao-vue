<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.URL, Email, CallTo and SIP).
import { computed, ref, watch } from 'vue'
import { safeLinkUrl, schemeLinkUrl } from '../../../core/files'
import { iconUrl as localIconUrl } from '../../../shell/assets'
import type { IconName } from '../../../shell/assets'
import { useFormContext } from '../context'
import { recordLanguage, scalarField, useSyncedDraft } from './common'
import type { ScalarWidgetProps } from './common'

const props = defineProps<ScalarWidgetProps>()
const { controller, ports } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))
const kind = computed(() => {
  const value = String(props.field.attributes.widget ?? adapter.value?.description.type ?? 'url')
  return value === 'email' || value === 'callto' || value === 'sip' ? value : 'url'
})
const inputType = computed(() => kind.value === 'email' ? 'email' : 'url')

const clientValue = computed(() => {
  void controller.revision
  void controller.displayVersion
  const value = adapter.value?.getClient(props.record)
  return value === null || value === undefined ? '' : String(value)
})
const draft = useSyncedDraft(clientValue)

const href = computed(() => {
  const value = clientValue.value
  if (kind.value === 'email') return schemeLinkUrl('mailto', value)
  if (kind.value === 'callto') return schemeLinkUrl('callto', value)
  if (kind.value === 'sip') return schemeLinkUrl('sip', value)
  return safeLinkUrl(value)
})

const icon = ref<string | undefined>(undefined)
let iconSequence = 0
watch(
  () => [
    props.record,
    controller.revision,
    controller.displayVersion,
    props.field.attributes.icon,
  ] as const,
  async () => {
    const sequence = ++iconSequence
    let value: unknown = props.field.attributes.icon
    if (typeof value === 'string' && Object.hasOwn(props.record.model.fields, value)) {
      value = props.record.model.fields[value].getClient(props.record)
    }
    const name = typeof value === 'string' && value ? value : 'tryton-public'
    const url = ports.getIconUrl
      ? await ports.getIconUrl(name)
      : localIconUrl(name as IconName)
    if (sequence === iconSequence) icon.value = url
  },
  { immediate: true },
)

async function commit(): Promise<void> {
  if (!adapter.value || props.state.readonly) return
  await adapter.value.setClient(props.record, draft.value)
}

function modified(): boolean {
  return clientValue.value !== draft.value
}

defineExpose({ commit, modified })
</script>

<template>
  <div
    class="form-link-field"
    :class="`form-${kind}`"
  >
    <div class="input-group input-group-sm">
      <input
        :id="controlId"
        v-model="draft.value"
        :type="state.invisible ? '' : inputType"
        class="form-control input-sm mousetrap sao-input"
        :name="field.name"
        :readonly="state.readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :accesskey="accesskey"
        :lang="recordLanguage(record)"
        @change="void commit()"
      >
      <span class="input-group-btn">
        <a
          v-show="href"
          class="btn btn-default form-link-field__open"
          :href="href"
          target="_blank"
          rel="noreferrer noopener"
        >
          <img
            v-if="icon"
            :src="icon"
            alt=""
            aria-hidden="true"
          >
        </a>
      </span>
    </div>
  </div>
</template>
