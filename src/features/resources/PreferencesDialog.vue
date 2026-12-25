<script setup lang="ts">
/* global HTMLElement, document */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watchEffect } from 'vue'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import { SaoForm, FormViewController } from '../../views/form'
import type { FormDescriptor } from '../../views/form'
import type { PreferencesController } from './preferences'

const props = withDefaults(defineProps<{
  controller: PreferencesController
  locale?: Locale
}>(), {
  locale: () => english,
})

const emit = defineEmits<{
  closed: []
  error: [error: unknown]
}>()

const modal = useTemplateRef('modal')
const revision = ref(0)
const loading = ref(true)
const formController = shallowRef<FormViewController>()
let restoreFocus: HTMLElement | null = null

const unsubscribeScreen = props.controller.screen.subscribe(() => {
  revision.value += 1
})
const unsubscribeController = props.controller.subscribe(() => {
  revision.value += 1
  if (props.controller.destroyed) close()
})

const descriptor = computed(() => {
  void revision.value
  return props.controller.screen.currentView
})

watchEffect(() => {
  const view = descriptor.value
  if ((view?.type === 'form' || view?.type === 'list-form') && formController.value?.view !== view) {
    formController.value = new FormViewController(view as FormDescriptor, props.controller.screen)
  } else if (!view || (view.type !== 'form' && view.type !== 'list-form')) {
    formController.value = undefined
  }
})

const formDescriptor = computed(() => {
  const view = descriptor.value
  if ((view?.type !== 'form' && view?.type !== 'list-form') || !formController.value) return null
  return { view: view as FormDescriptor, controller: formController.value }
})

async function close() {
  await nextTick()
  if (modal.value?.open) modal.value.close()
}

async function save() {
  if (loading.value) return
  await formController.value?.commit()
  await props.controller.response('RESPONSE_OK')
}

function cancel() {
  void props.controller.response('RESPONSE_CANCEL')
}

function restore() {
  restoreFocus?.focus()
  emit('closed')
}

onMounted(async () => {
  restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  await nextTick()
  modal.value?.showModal()
  try {
    await props.controller.open()
    revision.value += 1
  } catch (error) {
    emit('error', error)
    await close()
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => {
  unsubscribeScreen()
  unsubscribeController()
  if (!props.controller.destroyed) props.controller.destroy()
})
</script>

<template>
  <dialog
    ref="modal"
    class="sao-dialog sao-preferences-dialog"
    :aria-label="locale.gettext('Preferences')"
    @cancel.prevent="cancel"
    @close="restore"
  >
    <form
      novalidate
      @submit.prevent="void save()"
    >
      <h2>{{ locale.gettext('Preferences') }}</h2>
      <p
        v-if="loading"
        role="status"
      >
        {{ locale.gettext('Loading...') }}
      </p>
      <template v-else>
        <p
          v-if="controller.error"
          role="alert"
        >
          {{ controller.error }}
        </p>
        <SaoForm
          v-if="formDescriptor"
          :key="`${formDescriptor.view.type}:${formDescriptor.view.id}`"
          :view="formDescriptor.view"
          :screen="controller.screen"
          :controller="formDescriptor.controller"
        />
      </template>
      <div class="sao-dialog-actions">
        <button
          class="sao-button sao-button--link"
          type="button"
          @click="cancel"
        >
          {{ locale.gettext('Cancel') }}
        </button>
        <button
          class="sao-button sao-button--primary"
          type="submit"
          :disabled="loading"
        >
          {{ locale.gettext('OK') }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.sao-preferences-dialog {
  inline-size: min(54rem, calc(100vw - 2rem));
}

form {
  display: grid;
  gap: 0.75rem;
  max-inline-size: min(54rem, calc(100vw - 4rem));
}

.sao-dialog-actions {
  display: flex;
  gap: 0.5rem;
  justify-content: end;
}
</style>
