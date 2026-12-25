<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, onBeforeUnmount, ref } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import SaoIcon from '../shell/SaoIcon.vue'
import type { IconName } from '../shell/assets'
import { SaoForm } from '../views/form'
import type { FormActionPorts, FormDescriptor } from '../views/form'
import type { FormViewController } from '../views/form/controller'
import type { WidgetRendererRegistry } from '../views/registry'
import { ellipsize } from '../window/common'
import SaoInfoBar from '../window/SaoInfoBar.vue'
import type { WizardButtonState, WizardController } from './wizard'
import './wizard.css'

const props = withDefaults(defineProps<{
  controller: WizardController
  locale?: Locale
  widgets?: WidgetRendererRegistry
  formPorts?: FormActionPorts
}>(), {
  locale: () => english,
  widgets: () => ({}),
  formPorts: () => ({}),
})

const revision = ref(0)
const unsubscribe = props.controller.subscribe(() => {
  revision.value += 1
})
onBeforeUnmount(unsubscribe)

const screen = computed(() => {
  void revision.value
  return props.controller.screen
})
const descriptor = computed(() => {
  void revision.value
  return screen.value?.currentView ?? null
})
const formController = computed(() => {
  void revision.value
  const view = descriptor.value
  if (!view || (view.type !== 'form' && view.type !== 'list-form')) return undefined
  return screen.value?.currentViewController as FormViewController | undefined
})
const states = computed(() => {
  void revision.value
  return props.controller.buttonStates()
})
const title = computed(() => ellipsize(props.controller.name, 80, props.locale))

function respond(button: WizardButtonState['button']): void {
  if (button.forState !== props.controller.state) return
  void props.controller.response(button)
}

function clickButton(state: WizardButtonState): void {
  if (!state.primary) respond(state.button)
}

function submit(): void {
  const state = states.value.find(item => item.primary && !item.invisible && !item.disabled)
  if (state) respond(state.button)
}
</script>

<template>
  <form
    class="sao-wizard"
    novalidate
    @submit.prevent="submit"
  >
    <div class="sao-wizard__header">
      <h2
        class="sao-wizard__title"
        :title="controller.name"
      >
        {{ title }}
      </h2>
    </div>

    <div class="sao-wizard__body">
      <SaoForm
        v-if="descriptor && (descriptor.type === 'form' || descriptor.type === 'list-form') && screen"
        :key="`${controller.screenState}:${descriptor.type}:${descriptor.id}`"
        :view="descriptor as FormDescriptor"
        :screen="screen"
        :controller="formController"
        :widgets="widgets"
        :ports="formPorts"
      />
      <p
        v-else
        class="sao-wizard__loading"
      >
        {{ locale.gettext('Loading') }}
      </p>
    </div>

    <SaoInfoBar
      :info-bar="controller.infoBar"
      :locale="locale"
    />

    <div class="sao-dialog-actions sao-wizard__actions">
      <button
        v-for="state in states"
        v-show="!state.invisible"
        :key="`${state.button.forState}:${state.button.state}`"
        class="sao-button"
        :class="{
          'sao-button--primary': state.primary,
          'sao-button--link': state.link,
        }"
        :type="state.primary ? 'submit' : 'button'"
        :disabled="state.disabled"
        @click="clickButton(state)"
      >
        <SaoIcon
          v-if="state.icon"
          :name="state.icon as IconName"
        />
        {{ state.label }}
      </button>
    </div>
  </form>
</template>
