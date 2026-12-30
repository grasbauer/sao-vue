<script setup lang="ts">
/* global Event, HTMLElement, HTMLInputElement, MouseEvent */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed } from 'vue'
import SaoIcon from '../../../shell/SaoIcon.vue'
import { iconUrl } from '../../../shell/assets'
import type { IconName } from '../../../shell/assets'
import {
  richTextAlignmentCommands,
  richTextSelections,
  richTextStyleCommands,
} from './richtext'

const props = defineProps<{
  variant: 'form' | 'email'
  rtl: boolean
  readonly?: boolean
  gettext: (message: string) => string
}>()
const emit = defineEmits<{ command: [command: string, value?: string] }>()

const classes = computed(() => props.variant === 'form' ? {
  toolbar: 'btn-toolbar form-richtext__toolbar',
  group: 'btn-group',
  button: 'btn btn-default',
  dropdown: 'btn-group form-richtext__dropdown',
  summary: 'btn btn-default dropdown-toggle',
  menu: 'dropdown-menu form-richtext__menu',
  color: 'btn btn-default form-richtext__color',
} : {
  toolbar: 'sao-email-toolbar',
  group: 'sao-email-toolbar-group',
  button: '',
  dropdown: 'sao-email-toolbar-dropdown',
  summary: '',
  menu: 'sao-email-toolbar-menu',
  color: 'sao-email-color',
})

const groups = computed(() => [
  { key: 'style', commands: richTextStyleCommands },
  { key: 'alignment', commands: richTextAlignmentCommands(props.rtl) },
])

function iconName(name: string): IconName {
  return `tryton-format-${name}`
}

function toggleDropdown(event: MouseEvent): void {
  if (props.readonly) event.preventDefault()
}

function applySelection(command: string, value: string | number, event: MouseEvent): void {
  emit('command', command, String(value))
  ;(event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open')
}

function applyColor(event: Event): void {
  emit('command', 'foreColor', (event.target as HTMLInputElement).value)
}
</script>

<template>
  <div
    :class="classes.toolbar"
    role="toolbar"
  >
    <template
      v-for="group in groups"
      :key="group.key"
    >
      <div
        :class="classes.group"
        role="group"
      >
        <button
          v-for="spec in group.commands"
          :key="spec.command"
          type="button"
          :class="classes.button"
          :title="gettext(spec.label)"
          :aria-label="gettext(spec.label)"
          :disabled="readonly"
          @mousedown.prevent
          @click="emit('command', spec.command)"
        >
          <img
            v-if="variant === 'form'"
            class="icon"
            :src="iconUrl(iconName(spec.icon))"
            alt=""
            aria-hidden="true"
          >
          <SaoIcon
            v-else
            :name="iconName(spec.icon)"
          />
        </button>
      </div>
      <template v-if="group.key === 'style'">
        <details
          v-for="selection in richTextSelections"
          :key="selection.command"
          :class="classes.dropdown"
          data-sao-dropdown="true"
        >
          <summary
            :class="classes.summary"
            :data-variant="variant === 'email' ? 'default' : undefined"
            :aria-disabled="readonly || undefined"
            @mousedown.prevent
            @click="toggleDropdown"
          >
            {{ gettext(selection.heading) }}
            <span
              v-if="variant === 'form'"
              class="caret"
            />
          </summary>
          <div
            :class="classes.menu"
            role="menu"
          >
            <button
              v-for="option in selection.options"
              :key="String(option)"
              type="button"
              role="menuitem"
              :disabled="readonly"
              @mousedown.prevent
              @click="applySelection(selection.command, option, $event)"
            >
              {{ option }}
            </button>
          </div>
        </details>
      </template>
    </template>
    <input
      :class="classes.color"
      type="color"
      value="#000000"
      :disabled="readonly"
      :aria-label="gettext('Text color')"
      @mousedown.prevent
      @focusin="applyColor"
      @change="applyColor"
    >
  </div>
</template>
