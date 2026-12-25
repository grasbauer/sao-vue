<script setup lang="ts">
/* global HTMLInputElement, HTMLElement, KeyboardEvent, Event, FocusEvent, Node, window */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/view/form.js (Sao.View.Form.Many2One/One2One/Reference)
// and sao/src/common.js (InputCompletion/update_completion).
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { Group, Model } from '../../../data'
import type { DataConfig, FieldAdapter } from '../../../data/types'
import type { RpcObject } from '../../../protocol/codec'
import type { ModelAccessProvider } from '../../../services/metadata'
import { DomainParser } from '../../../domain'
import { ScreenController } from '../../../screens/controller'
import type { ScreenViewDefinition } from '../../../screens/view'
import { english } from '../../../i18n/locale'
import { iconUrl } from '../../../shell/assets'
import type { FormWindowOptions } from '../../../window/form'
import { FormWindowController } from '../../../window/form'
import { SearchWindowController } from '../../../window/search'
import SearchDialog from '../../../window/SearchDialog.vue'
import FormDialog from '../../../window/FormDialog.vue'
import type { SearchWindowSelection } from '../../../window/search'
import { useFormContext } from '../context'
import { relationBreadcrumb, scalarField } from './common'
import type { ScalarWidgetProps } from './common'
import {
  completionEnabled,
  createAttributeEnabled,
  modelAccessRight,
  removeNewline,
  updateCompletion,
  useReferenceSelection,
  viewIdsFor,
} from './relational'
import type { CompletionEntry } from './relational'


const props = defineProps<ScalarWidgetProps>()
const { controller, widgets, ports } = useFormContext()

const adapter = computed(() => scalarField(props.record, props.field))
const isReference = computed(() => Boolean(adapter.value?.isReference))
const root = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const draft = ref('')
const selectedModel = ref('')
const completionOpen = ref(false)
const completionEntries = ref<CompletionEntry[]>([])
const activeCompletionIndex = ref(-1)
const searchDialog = shallowRef<SearchWindowController | null>(null)
const formDialog = shallowRef<FormWindowController | null>(null)
const popup = ref(false)
const selecting = ref(false)
const localRevision = ref(0)

const { options: referenceOptions, helps: referenceHelps } = useReferenceSelection(props, adapter, controller)

type RelationGroup = {
  readonly modelAccess?: ModelAccessProvider
  readonly config?: DataConfig
}

function currentAdapter(): FieldAdapter | undefined {
  return adapter.value
}

function referenceValue(): readonly [string, string] | null {
  if (!isReference.value) return null
  const value = currentAdapter()?.getClient(props.record)
  if (!Array.isArray(value)) return null
  return [String(value[0] ?? ''), removeNewline(value[1])]
}

const clientText = computed(() => {
  void localRevision.value
  void controller.revision
  void controller.displayVersion
  const field = currentAdapter()
  if (!field) return ''
  if (isReference.value) return referenceValue()?.[1] ?? ''
  return removeNewline(field.getClient(props.record))
})

const clientModel = computed(() => {
  void localRevision.value
  void controller.revision
  void controller.displayVersion
  return referenceValue()?.[0] ?? ''
})

watch([clientText, clientModel], () => {
  draft.value = clientText.value
  if (isReference.value) selectedModel.value = clientModel.value
}, { immediate: true })

const completionActive = computed(() => completionEnabled(props.field.attributes))
const readonly = computed(() => props.state.readonly)
const fieldModel = computed(() => {
  if (isReference.value) return selectedModel.value || null
  const relation = props.field.attributes.relation
  return typeof relation === 'string' && relation ? relation : null
})
const readAccess = computed(() => modelAccessRight(props.record, fieldModel.value, 'read'))
const createAccess = computed(() => createAttributeEnabled(props.field.attributes.create)
  && modelAccessRight(props.record, fieldModel.value, 'create'))

function rawValue(): unknown {
  return currentAdapter()?.get(props.record)
}

function referenceParts(value: unknown): [string, number | null] | null {
  if (typeof value !== 'string' || !value) return null
  const [model, rawId] = value.split(',')
  const parsed = parseInt(rawId, 10)
  return [model ?? '', Number.isNaN(parsed) ? null : parsed]
}

function hasTarget(value = rawValue()): boolean {
  void localRevision.value
  void controller.displayVersion
  if (!isReference.value) return value !== null && value !== undefined
  const parts = referenceParts(value)
  return Boolean(parts && parts[0] === fieldModel.value && parts[1] !== null && parts[1] >= 0)
}

function idFromValue(value: unknown): number {
  if (!isReference.value) return Number(value)
  return referenceParts(value)?.[1] ?? -1
}

function valueFromId(id: number | null, name = ''): unknown {
  if (!isReference.value) return [id, name]
  return [fieldModel.value ?? '', [id, name]]
}

async function setFieldClient(value: unknown, forceChange = false): Promise<void> {
  const pending = currentAdapter()?.setClient(props.record, value, forceChange)
  localRevision.value += 1
  await pending
  localRevision.value += 1
}

function syncDraft(): void {
  draft.value = clientText.value
  if (isReference.value) selectedModel.value = clientModel.value
}

async function applyFieldValue(value: unknown, forceChange = false): Promise<void> {
  await setFieldClient(value, forceChange)
  syncDraft()
}

const primaryIcon = computed(() => hasTarget() ? 'tryton-open' as const : null)
const secondaryIcon = computed(() => {
  if (readonly.value) return null
  return hasTarget() ? 'tryton-clear' as const : 'tryton-search' as const
})
const primaryLabel = computed(() => primaryIcon.value ? english.gettext('Open the record') : '')
const secondaryLabel = computed(() => secondaryIcon.value === 'tryton-clear'
  ? english.gettext('Clear the field')
  : english.gettext('Search a record'))

const rootClass = computed(() => ({
  'form-reference': isReference.value,
  'form-one2one': !isReference.value && currentAdapter()?.description.type === 'one2one',
  'form-many2one': !isReference.value && currentAdapter()?.description.type !== 'one2one',
  'form-inline': isReference.value,
  dropdown: completionActive.value,
}))

function makeScreen(kind: 'form' | 'tree', search = false): ScreenController | null {
  const modelName = fieldModel.value
  const field = currentAdapter()
  if (!modelName || !field) return null
  const context = search ? field.getSearchContext(props.record) : field.getContext(props.record)
  const relationModel = new Model(modelName, props.record.model.session)
  const sourceGroup = props.record.group as RelationGroup
  const group = new Group(relationModel, {
    context,
    ...(sourceGroup.config ? { config: sourceGroup.config } : {}),
    ...(sourceGroup.modelAccess ? { modelAccess: sourceGroup.modelAccess } : {}),
  })
  const attributes = props.field.attributes
  return new ScreenController(group, {
    mode: [kind],
    domain: field.getDomain(props.record),
    order: field.getSearchOrder(props.record),
    readonly: kind === 'tree' ? true : readonly.value,
    excludeField: typeof attributes.relation_field === 'string' ? attributes.relation_field : undefined,
    viewIds: viewIdsFor(kind, attributes),
    viewsPreload: typeof attributes.views === 'object' && attributes.views !== null
      ? attributes.views as Readonly<Partial<Record<string, ScreenViewDefinition>>>
      : undefined,
  })
}

async function choiceFromScreen(screen: ScreenController): Promise<readonly [number, string] | null> {
  const record = screen.currentRecord
  if (!record || record.id < 0) return null
  return [record.id, await record.recName()]
}

function presentForm(screen: ScreenController, options: FormWindowOptions): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false
    const finish = (result: boolean) => {
      if (settled) return
      settled = true
      popup.value = false
      resolve(result)
    }
    formDialog.value = new FormWindowController(screen, finish, {
      title: typeof props.field.attributes.string === 'string' ? props.field.attributes.string : undefined,
      breadcrumb: relationBreadcrumb(props.record, props.field),
      ...options,
      onDestroy: () => finish(false),
    })
  })
}

function presentSearch(screen: ScreenController, searchFilter: string): Promise<SearchWindowSelection | null> {
  return new Promise(resolve => {
    const finish = (result: SearchWindowSelection | null) => {
      popup.value = false
      resolve(result)
    }
    searchDialog.value = new SearchWindowController(screen, finish, {
      title: typeof props.field.attributes.string === 'string' ? props.field.attributes.string : undefined,
      breadcrumb: relationBreadcrumb(props.record, props.field),
      domain: currentAdapter()?.getDomain(props.record) ?? [],
      context: currentAdapter()?.getSearchContext(props.record) ?? {},
      order: currentAdapter()?.getSearchOrder(props.record) ?? null,
      selectionMultiple: false,
      allowNew: createAccess.value,
      searchFilter,
      openForm: async () => openCreateForm({}, false),
    })
  })
}

async function searchAndSet(text = draft.value): Promise<void> {
  const screen = makeScreen('tree', true)
  if (!screen) {
    popup.value = false
    return
  }
  try {
    const parser = new DomainParser()
    const result = await presentSearch(screen, String(parser.quote(text)))
    const first = result?.[0]
    if (first) {
      await applyFieldValue(valueFromId(first[0], first[1]), true)
    }
  } catch {
    popup.value = false
  }
}

async function openExistingRecord(): Promise<void> {
  const screen = makeScreen('form')
  const id = idFromValue(rawValue())
  if (!screen || id < 0) {
    popup.value = false
    return
  }
  try {
    await screen.switchView({ type: 'form', display: false })
    await screen.load([id], false)
    const record = screen.group.get(id)
    if (record) await screen.selectRecord(record)
    const saved = await presentForm(screen, {
      saveCurrent: true,
      access: (props.record.group as RelationGroup).modelAccess,
    })
    const choice = await choiceFromScreen(screen)
    if (saved && choice) {
      await applyFieldValue(valueFromId(choice[0], choice[1]), true)
    }
  } catch {
    popup.value = false
  }
}

async function openCreateForm(
  defaults: RpcObject = {},
  useDraftName = true,
): Promise<readonly [number, string] | null> {
  const screen = makeScreen('form', true)
  if (!screen) return null
  const initial = { ...defaults }
  if (useDraftName) initial.rec_name = draft.value
  try {
    const saved = await presentForm(screen, {
      new: true,
      saveCurrent: true,
      defaults: initial,
      access: (props.record.group as RelationGroup).modelAccess,
    })
    return saved ? await choiceFromScreen(screen) : null
  } catch {
    return null
  }
}

async function createRecord(defaults: RpcObject = {}): Promise<void> {
  const model = fieldModel.value
  if (!model || !createAccess.value || popup.value) return
  popup.value = true
  const created = await openCreateForm(defaults)
  popup.value = false
  if (created) {
    await applyFieldValue(valueFromId(created[0], created[1]))
  }
}

async function edit(kind: 'primary' | 'secondary' = 'primary'): Promise<void> {
  const model = fieldModel.value
  if (!model || !readAccess.value) return
  const value = rawValue()
  if (kind === 'secondary' && !readonly.value && hasTarget(value)) {
    await applyFieldValue(valueFromId(null, ''))
    input.value?.focus()
    return
  }
  if (popup.value) return
  popup.value = true
  if (hasTarget(value)) await openExistingRecord()
  else await searchAndSet(draft.value)
}

async function activate(): Promise<void> {
  const model = fieldModel.value
  if (!model || !readAccess.value || popup.value) return
  if (hasTarget()) return
  const required = Boolean(currentAdapter()?.getStateAttrs(props.record).required)
  if (readonly.value || (!draft.value && !required)) return
  popup.value = true
  await searchAndSet(draft.value)
}

async function clearValue(): Promise<void> {
  await applyFieldValue(valueFromId(null, ''))
}

function keyNumber(event: KeyboardEvent): number {
  const key = event.key
  if (key === 'Tab') return 9
  if (key === 'Enter') return 13
  if (key === 'Escape') return 27
  if (key === 'Backspace') return 8
  if (key === 'Delete') return 46
  if (key === 'F2') return 113
  if (key === 'F3') return 114
  if (key === 'ArrowDown' || key === 'Down') return 40
  return Number((event as KeyboardEvent & { which?: number; keyCode?: number }).which
    ?? (event as KeyboardEvent & { keyCode?: number }).keyCode ?? 0)
}

async function keyPress(event: KeyboardEvent): Promise<void> {
  const code = keyNumber(event)
  if (code === 27) {
    if (completionOpen.value) {
      event.preventDefault()
      event.stopPropagation()
      closeCompletion()
    }
    return
  }
  if (code === 40 && completionOpen.value) {
    event.preventDefault()
    event.stopPropagation()
    await focusCompletion(0)
    return
  }

  const editable = !readonly.value
  const activateKeys = completionActive.value ? [9] : [9, 13]
  if (code === 114 && editable && createAccess.value) {
    event.preventDefault()
    await createRecord()
  } else if (code === 113 && readAccess.value) {
    event.preventDefault()
    await edit()
  } else if (activateKeys.includes(code) && editable) {
    if (completionOpen.value) return
    await activate()
  } else if (hasTarget() && editable) {
    if (clientText.value !== draft.value || code === 8 || code === 46) await clearValue()
  }
}

function scheduleCompletion(): void {
  if (!completionActive.value) return
  const text = draft.value
  window.setTimeout(() => void refreshCompletion(text), 300)
}

let completionEpoch = 0
async function refreshCompletion(text: string): Promise<void> {
  if (!completionActive.value || text !== draft.value) return
  const epoch = ++completionEpoch
  const field = currentAdapter()
  const model = fieldModel.value
  if (!field || !model || !text) {
    completionEntries.value = []
    completionOpen.value = false
    return
  }
  const value = rawValue()
  if (hasTarget(value) && idFromValue(value) >= 0) {
    completionEntries.value = []
    completionOpen.value = false
    return
  }
  const entries = await updateCompletion(text, props.record, field, model, createAccess.value)
  if (epoch !== completionEpoch || text !== draft.value) return
  completionEntries.value = entries
  activeCompletionIndex.value = entries.length ? 0 : -1
  completionOpen.value = Boolean(text && (entries.length || readAccess.value || createAccess.value))
}

function onInput(event: Event): void {
  draft.value = (event.target as HTMLInputElement).value
  scheduleCompletion()
}

function closeCompletion(): void {
  completionOpen.value = false
  activeCompletionIndex.value = -1
}

async function focusCompletion(index: number): Promise<void> {
  activeCompletionIndex.value = index
  await nextTick()
  const links = root.value?.querySelectorAll('.dropdown-completion li a')
  const item = links?.[index]
  if (item instanceof HTMLElement) item.focus()
}

async function completionMenuKeydown(event: KeyboardEvent): Promise<void> {
  const code = keyNumber(event)
  const count = completionEntries.value.length
  if (code === 27) {
    event.preventDefault()
    event.stopPropagation()
    closeCompletion()
    input.value?.focus()
  } else if (code === 40) {
    event.preventDefault()
    await focusCompletion(Math.min(count - 1, activeCompletionIndex.value + 1))
  } else if (event.key === 'ArrowUp' || event.key === 'Up') {
    event.preventDefault()
    await focusCompletion(Math.max(0, activeCompletionIndex.value - 1))
  }
}

async function selectCompletion(value: CompletionEntry): Promise<void> {
  selecting.value = true
  try {
    input.value?.focus()
    closeCompletion()
    if (value.id !== null) {
      const name = removeNewline(value.rec_name ?? value.name)
      draft.value = name
      await applyFieldValue(valueFromId(value.id, name), true)
    } else {
      await createRecord(value.defaults ?? {})
    }
    input.value?.focus()
  } finally {
    selecting.value = false
  }
}

function completionAction(action: 'search' | 'create'): void {
  closeCompletion()
  if (action === 'search') void edit()
  else void createRecord()
  draft.value = ''
}

async function selectChanged(): Promise<void> {
  if (!isReference.value) return
  draft.value = ''
  closeCompletion()
  const model = selectedModel.value
  await setFieldClient(model ? [model, [-1, '']] : ['', ''])
}

async function commit(): Promise<void> {
  const field = currentAdapter()
  if (!field || readonly.value) return
  if (isReference.value) {
    if (!fieldModel.value) {
      await setFieldClient(draft.value ? ['', draft.value] : null)
      return
    }
    const current = referenceValue()
    const currentModel = current?.[0] ?? ''
    const currentName = current?.[1] ?? ''
    if (currentModel !== fieldModel.value || currentName !== draft.value) {
      await setFieldClient(null)
      draft.value = ''
    }
    return
  }
  if (clientText.value !== draft.value) {
    await applyFieldValue(valueFromId(null, ''))
  }
}

function modified(): boolean {
  if (!currentAdapter()) return false
  if (isReference.value) return clientModel.value !== (selectedModel.value || '') || clientText.value !== draft.value
  return clientText.value !== draft.value
}

function focusOut(event: FocusEvent): void {
  const target = event.relatedTarget
  if (target instanceof Node && root.value?.contains(target)) return
  if (popup.value || selecting.value || searchDialog.value || formDialog.value) return
  const wasCompleting = completionActive.value && completionOpen.value
  closeCompletion()
  if (!wasCompleting) void commit()
}

function searchClosed(): void {
  searchDialog.value = null
}

function formClosed(): void {
  formDialog.value = null
}

onBeforeUnmount(() => {
  completionEpoch += 1
  searchDialog.value?.destroy()
  formDialog.value?.destroy()
})

defineExpose({ commit, modified })
</script>

<template>
  <div
    ref="root"
    class="form-relational"
    :class="rootClass"
    @focusout="focusOut"
  >
    <select
      v-if="isReference"
      v-model="selectedModel"
      class="form-control input-sm sao-input form-reference__model"
      :aria-label="String(field.attributes.string ?? field.name)"
      :title="String(field.attributes.string ?? field.name)"
      :disabled="readonly"
      @change="void selectChanged()"
    >
      <option
        v-for="option in referenceOptions"
        :key="String(option.value ?? '')"
        :value="String(option.value ?? '')"
        :title="typeof referenceHelps[String(option.value)] === 'string' ? String(referenceHelps[String(option.value)]) : undefined"
      >
        {{ option.label }}
      </option>
    </select>
    <div
      class="input-group input-group-sm input-icon"
      :class="{
        'input-icon-primary': primaryIcon,
        'input-icon-secondary': secondaryIcon,
      }"
    >
      <input
        :id="controlId"
        ref="input"
        :value="draft"
        type="text"
        class="form-control input-sm mousetrap sao-input form-relational__input"
        :name="field.name"
        autocomplete="off"
        :readonly="readonly"
        :required="state.required"
        :aria-labelledby="labelId"
        :aria-invalid="state.invalid || undefined"
        :aria-expanded="completionActive ? completionOpen : undefined"
        :accesskey="accesskey"
        role="combobox"
        @input="onInput"
        @keydown="void keyPress($event)"
      >
      <span
        v-if="primaryIcon"
        class="icon-input icon-primary"
      >
        <button
          class="btn btn-link form-relational__button form-relational__button-primary"
          type="button"
          tabindex="-1"
          :disabled="!readAccess"
          :aria-label="primaryLabel"
          :title="primaryLabel"
          @click="void edit('primary')"
        >
          <img
            class="icon"
            :src="iconUrl(primaryIcon)"
            alt=""
            aria-hidden="true"
          >
        </button>
      </span>
      <span
        v-if="secondaryIcon"
        class="icon-input icon-secondary"
      >
        <button
          class="btn btn-link form-relational__button form-relational__button-secondary"
          type="button"
          tabindex="-1"
          :disabled="readonly"
          :aria-label="secondaryLabel"
          :title="secondaryLabel"
          @click="void edit('secondary')"
        >
          <img
            class="icon"
            :src="iconUrl(secondaryIcon)"
            alt=""
            aria-hidden="true"
          >
        </button>
      </span>
      <ul
        v-if="completionActive && completionOpen"
        class="dropdown-menu dropdown-completion form-relational__completion"
        role="listbox"
        @keydown="void completionMenuKeydown($event)"
      >
        <li
          v-for="(entry, index) in completionEntries"
          :key="entry.id ?? `create-${index}`"
          class="completion"
        >
          <a
            href="#"
            role="option"
            :aria-selected="activeCompletionIndex === index"
            @mousedown.prevent
            @click.prevent="void selectCompletion(entry)"
            @focus="activeCompletionIndex = index"
          >{{ String(entry.name ?? entry.rec_name ?? '') }}</a>
        </li>
        <li
          v-if="readAccess || createAccess"
          class="dropdown-header dropdown-action"
        >
          <ul class="list-unstyled">
            <li
              v-if="readAccess"
              class="action action-search"
            >
              <a
                href="#"
                @click.prevent="completionAction('search')"
              >{{ english.gettext('Search...') }}</a>
            </li>
            <li
              v-if="createAccess"
              class="action action-create"
            >
              <a
                href="#"
                @click.prevent="completionAction('create')"
              >{{ english.gettext('Create...') }}</a>
            </li>
          </ul>
        </li>
      </ul>
    </div>

    <SearchDialog
      v-if="searchDialog"
      :controller="searchDialog"
      :can-create="createAccess"
      @closed="searchClosed"
    />
    <FormDialog
      v-if="formDialog"
      :controller="formDialog"
      :widgets="widgets"
      :form-ports="ports"
      @closed="formClosed"
    />
  </div>
</template>
