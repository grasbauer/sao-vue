<script setup lang="ts">
/* global window, KeyboardEvent, HTMLElement, HTMLInputElement, HTMLTextAreaElement, setTimeout, clearTimeout */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Ported from Tryton's sao/src/chat.js modal panel.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { dateFormat, formatDateTime } from '../../core/values/temporal-format'
import { english } from '../../i18n/locale'
import type { Locale } from '../../i18n/locale'
import SaoIcon from '../../shell/SaoIcon.vue'
import { sizedAvatarUrl } from '../../shell/assets'
import type { ChatFollower, RecordChatController } from './controller'
import './chat.css'

const props = withDefaults(defineProps<{
  controller: RecordChatController
  locale?: Locale
  confirm?: (message: string) => boolean | Promise<boolean>
  localeDateFormat?: string
}>(), { locale: () => english, confirm: undefined, localeDateFormat: undefined })

const version = ref(0)
const searchText = ref('')
const completions = shallowRef<ChatFollower[]>([])
const completionOpen = ref(false)
const followersOpen = ref(false)
const draft = ref('')
const internal = ref(false)
const errorMessage = ref('')
const messageList = ref<HTMLElement>()
const followerInput = ref<HTMLInputElement>()
const messageInput = ref<HTMLTextAreaElement>()
let completionTimer: ReturnType<typeof setTimeout> | undefined
let completionEpoch = 0
let lastMessages = props.controller.messages

const unsubscribeController = props.controller.subscribe(() => {
  version.value += 1
  if (lastMessages !== props.controller.messages) {
    lastMessages = props.controller.messages
    void nextTick(scrollMessages)
  }
})

onMounted(() => {
  void props.controller.open().catch(reportError)
})

onBeforeUnmount(() => {
  clearTimeout(completionTimer)
  unsubscribeController()
})

const messages = computed(() => {
  void version.value
  return props.controller.messages
})
const followers = computed(() => {
  void version.value
  return props.controller.followers.filter(follower => (
    !(follower.type === 'user' && follower.key === props.controller.currentLogin)
  ))
})
const subscribed = computed(() => {
  void version.value
  return props.controller.subscribed
})
const sending = computed(() => {
  void version.value
  return props.controller.sending
})

function reportError(error: unknown): void {
  errorMessage.value = error instanceof Error ? error.message : String(error)
}

function avatarSize(url: string | null, size = 32): string {
  return sizedAvatarUrl(url, size)
}

function timestamp(message: { timestamp: Parameters<typeof formatDateTime>[1] }): string {
  return formatDateTime(`${dateFormat(undefined, props.localeDateFormat)} %X`, message.timestamp, props.locale.language)
}

function scrollMessages(): void {
  const element = messageList.value
  if (element) element.scrollTop = element.scrollHeight
}

function queueCompletion(search: string): void {
  clearTimeout(completionTimer)
  completionTimer = setTimeout(() => void updateCompletions(search), 300)
}

async function updateCompletions(search: string): Promise<void> {
  const epoch = ++completionEpoch
  if (!search) {
    completions.value = []
    completionOpen.value = false
    return
  }
  try {
    const values = await props.controller.searchFollowers(search)
    if (epoch !== completionEpoch || search !== searchText.value) return
    completions.value = values
    completionOpen.value = Boolean(values.length)
  } catch (error) {
    if (epoch === completionEpoch) {
      completions.value = []
      completionOpen.value = false
      reportError(error)
    }
  }
}

watch(searchText, queueCompletion)

async function selectFollower(follower: ChatFollower): Promise<void> {
  try {
    await props.controller.addFollower(follower)
    searchText.value = ''
    completions.value = []
    completionOpen.value = false
    followerInput.value?.focus()
  } catch (error) {
    reportError(error)
  }
}

function completionKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    completionOpen.value = false
  } else if (event.key === 'ArrowDown' && completionOpen.value) {
    event.preventDefault()
    const first = (event.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>('.completion a')
    first?.focus()
  }
}

async function toggleFollowers(): Promise<void> {
  followersOpen.value = !followersOpen.value
  if (followersOpen.value) {
    try {
      await props.controller.refreshFollowers()
    } catch (error) {
      reportError(error)
    }
  }
}

async function setSubscribed(value: boolean): Promise<void> {
  try {
    await props.controller.setSubscribed(value)
  } catch (error) {
    reportError(error)
  }
}

async function removeFollower(follower: ChatFollower): Promise<void> {
  const message = props.locale.gettext('Are you sure to unsubscribe "%1" from this channel?', follower.name)
  try {
    if (!await (props.confirm ?? (text => window.confirm(text)))(message)) return
    await props.controller.removeFollower(follower)
    await props.controller.refreshFollowers()
  } catch (error) {
    reportError(error)
  }
}

async function send(): Promise<void> {
  if (props.controller.sending) return
  try {
    await props.controller.sendMessage(draft.value, internal.value)
    draft.value = ''
    internal.value = false
    messageInput.value?.focus()
  } catch (error) {
    reportError(error)
  }
}

function messageKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && event.ctrlKey) {
    event.preventDefault()
    void send()
  }
}
</script>

<template>
  <div class="chat">
    <div
      class="btn-toolbar"
      role="toolbar"
    >
      <div
        class="input-group dropdown"
        role="group"
      >
        <input
          ref="followerInput"
          v-model="searchText"
          class="form-control input-sm"
          autocomplete="off"
          :placeholder="locale.gettext('Add a follower')"
          :title="locale.gettext('Subscribe a follower to this channel')"
          @keydown="completionKeydown"
        >
        <ul
          v-if="completionOpen"
          class="dropdown-menu dropdown-completion"
          role="listbox"
        >
          <li
            v-for="follower in completions"
            :key="`${follower.type}:${follower.key}`"
            class="completion"
          >
            <a
              href="#"
              :title="follower.key"
              @click.prevent="selectFollower(follower)"
            >
              <img
                v-if="avatarSize(follower.avatarUrl)"
                class="img-circle"
                :src="avatarSize(follower.avatarUrl)"
                alt=""
                width="32"
                height="32"
              >
              <span>{{ follower.name }}</span>
            </a>
          </li>
        </ul>
      </div>
      <div
        class="btn-group dropdown"
        role="group"
      >
        <button
          type="button"
          class="btn btn-default pull-right dropdown-toggle"
          :class="{ active: subscribed }"
          :aria-expanded="followersOpen"
          aria-haspopup="true"
          :title="locale.gettext('Show followers')"
          @click="toggleFollowers"
        >
          <SaoIcon :name="subscribed ? 'tryton-notification-on' : 'tryton-notification-off'" />
        </button>
        <ul
          v-if="followersOpen"
          class="dropdown-menu dropdown-menu-right"
          role="menu"
        >
          <li role="presentation">
            <button
              type="button"
              class="chat-subscribe-action"
              :class="subscribed ? 'text-danger text-uppercase' : 'text-primary text-uppercase'"
              @click="setSubscribed(!subscribed)"
            >
              {{ subscribed ? locale.gettext('Unsubscribe') : locale.gettext('Subscribe') }}
            </button>
          </li>
          <li
            v-if="followers.length"
            class="divider"
            role="separator"
          />
          <li
            v-for="follower in followers"
            :key="`${follower.type}:${follower.key}`"
            role="presentation"
          >
            <div
              class="chat-follower"
              :title="follower.key"
            >
              <img
                v-if="avatarSize(follower.avatarUrl)"
                class="img-circle chat-avatar"
                :src="avatarSize(follower.avatarUrl)"
                alt=""
                width="32"
                height="32"
              >
              <span>{{ follower.name }}</span>
              <button
                class="btn btn-link"
                :title="locale.gettext('Unsubscribe')"
                type="button"
                @click="removeFollower(follower)"
              >
                ×
              </button>
            </div>
          </li>
        </ul>
      </div>
    </div>
    <p
      v-if="errorMessage"
      role="alert"
    >
      {{ errorMessage }}
    </p>
    <div class="chat-messages-outer">
      <div
        ref="messageList"
        class="chat-messages"
      >
        <template
          v-for="message in messages"
          :key="message.id ?? `${message.author}:${message.content}`"
        >
          <div
            v-if="message.user"
            class="media chat-message"
          >
            <div class="media-left">
              <img
                v-if="avatarSize(message.avatarUrl)"
                class="media-object img-circle chat-avatar"
                :src="avatarSize(message.avatarUrl)"
                :alt="message.author"
                width="32"
                height="32"
              >
            </div>
            <div class="media-body well well-sm">
              <h6 class="media-heading">
                {{ message.author }}
                <small class="text-muted pull-right">{{ timestamp(message) }}</small>
              </h6>
              <div
                class="chat-content"
                :class="`chat-content-${message.audience}`"
              >
                {{ message.content }}
              </div>
            </div>
          </div>
          <div
            v-else
            class="media chat-message system-message"
          >
            <div
              class="chat-content"
              :title="timestamp(message)"
            >
              {{ message.content }}
            </div>
          </div>
        </template>
      </div>
    </div>
    <hr>
    <form @submit.prevent="send">
      <div class="form-group">
        <textarea
          ref="messageInput"
          v-model="draft"
          class="input-sm form-control"
          :placeholder="locale.gettext('Enter a message')"
          :disabled="sending"
          @keydown="messageKeydown"
        />
      </div>
      <div class="checkbox">
        <label>
          <input
            v-model="internal"
            type="checkbox"
            :disabled="sending"
          >
          {{ locale.gettext('Make this an internal message') }}
        </label>
      </div>
      <button
        class="btn btn-block btn-default"
        type="submit"
        :aria-label="locale.gettext('Submit the message')"
        :title="locale.gettext('Send')"
        :disabled="sending"
      >
        {{ locale.gettext('Send') }}
      </button>
    </form>
  </div>
</template>
