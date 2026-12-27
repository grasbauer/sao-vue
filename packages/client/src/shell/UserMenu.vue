<script setup lang="ts">
/* global HTMLDetailsElement */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { ref } from 'vue'
import { english } from '@sao-vue/sdk'
import type { Locale } from '@sao-vue/sdk'
import type { IconFactory } from './icons'
import type { UserNotification } from './notification-menu'
import { sizedAvatarUrl } from './assets'
import NotificationBadge from './NotificationBadge.vue'
import ResolvedIcon from './ResolvedIcon.vue'
import SaoIcon from './SaoIcon.vue'

withDefaults(defineProps<{
  status: string
  company?: string
  avatarOnly?: boolean
  kind: 'account' | 'notifications'
  avatarUrl?: string | null
  avatarBadgeUrl?: string | null
  icons: IconFactory
  locale?: Locale
  notifications?: readonly UserNotification[] | null
  notificationsLoading?: boolean
  notificationCount?: number
  notificationBadgeVisible?: boolean
}>(), {
  locale: () => english,
  company: '',
  avatarUrl: null,
  avatarBadgeUrl: null,
  notifications: null,
  notificationsLoading: false,
  notificationCount: 0,
  notificationBadgeVisible: true,
})

const emit = defineEmits<{
  preferences: []
  help: []
  logout: []
  menuOpen: []
  openNotification: [notification: UserNotification]
  openAllNotifications: []
}>()

const details = ref<HTMLDetailsElement>()

function opened() {
  if (details.value?.open) emit('menuOpen')
}

function close() {
  details.value?.removeAttribute('open')
}

function run(action: 'preferences' | 'help' | 'logout') {
  close()
  if (action === 'preferences') emit('preferences')
  else if (action === 'help') emit('help')
  else emit('logout')
}

function activate(notification: UserNotification) {
  close()
  emit('openNotification', notification)
}

function activateAll() {
  close()
  emit('openAllNotifications')
}
</script>

<template>
  <details
    ref="details"
    :data-kind="kind"
    data-sao-dropdown="true"
    @toggle="opened"
  >
    <summary
      :title="status"
      :aria-label="kind === 'account' && !avatarOnly && company ? `${company} — ${status}` : status"
    >
      <NotificationBadge
        v-if="kind === 'notifications'"
        :count="notificationCount"
        :visible="notificationBadgeVisible"
      />
      <SaoIcon
        v-if="kind === 'notifications'"
        name="tryton-notification"
      />
      <span v-else>
        <img
          v-if="avatarUrl"
          :src="sizedAvatarUrl(avatarUrl, 30)"
          alt=""
        >
        <span
          v-else
          aria-hidden="true"
        >{{ status.trim().charAt(0).toUpperCase() }}</span>
        <img
          v-if="avatarBadgeUrl"
          data-badge
          :src="sizedAvatarUrl(avatarBadgeUrl, 15)"
          alt=""
        >
      </span>
      <span
        v-if="kind === 'account' && !avatarOnly && company"
        :title="company"
        dir="auto"
      >{{ company }}</span>
    </summary>
    <ul role="menu">
      <li
        v-if="kind !== 'account' && notificationsLoading"
        data-empty
        role="presentation"
      >
        {{ locale.gettext('Loading...') }}
      </li>
      <li
        v-else-if="kind !== 'account' && notifications && !notifications.length"
        data-empty
        role="presentation"
      >
        {{ locale.gettext('No notifications at this time') }}
      </li>
      <template v-else-if="kind !== 'account'">
        <li
          v-for="notification in notifications ?? []"
          :key="notification.id"
          :data-unread="notification.unread"
          role="presentation"
        >
          <button
            type="button"
            role="menuitem"
            @click="activate(notification)"
          >
            <ResolvedIcon
              :factory="icons"
              :name="notification.icon ?? 'tryton-notification'"
            />
            <span>
              <strong
                :title="notification.label"
              >{{ notification.label }}</strong>
              <small
                :title="notification.description"
              >{{ notification.description }}</small>
            </span>
          </button>
        </li>
      </template>
      <li
        v-if="kind !== 'account'"
        role="presentation"
      >
        <button
          type="button"
          role="menuitem"
          @click="activateAll"
        >
          {{ locale.gettext('All Notifications...') }}
        </button>
      </li>
      <li
        v-if="kind !== 'notifications'"
        role="presentation"
      >
        <button
          type="button"
          role="menuitem"
          @click="run('preferences')"
        >
          <ResolvedIcon
            :factory="icons"
            name="tryton-launch"
          />
          {{ locale.gettext('Preferences...') }}
        </button>
      </li>
      <li
        v-if="kind !== 'notifications'"
        role="presentation"
      >
        <button
          type="button"
          role="menuitem"
          aria-keyshortcuts="F1"
          @click="run('help')"
        >
          <ResolvedIcon
            :factory="icons"
            name="tryton-question"
          />
          {{ locale.gettext('Help...') }}
        </button>
      </li>
      <li
        v-if="kind !== 'notifications'"
        role="presentation"
      >
        <button
          type="button"
          role="menuitem"
          @click="run('logout')"
        >
          <ResolvedIcon
            :factory="icons"
            name="tryton-exit"
          />
          {{ locale.gettext('Logout') }}
        </button>
      </li>
    </ul>
  </details>
</template>

<style scoped>
details[data-kind='notifications'] > summary {
  position: relative;
  list-style: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  inline-size: 2.25rem;
  min-block-size: 2.25rem;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 0.5rem;
  background: transparent;
  color: var(--sao-text);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 120ms ease, background 120ms ease, box-shadow 120ms ease, color 120ms ease, transform 120ms ease;
}

details[data-kind='notifications'] > summary:hover {
  background: var(--sao-primary-soft);
  border-color: transparent;
  color: var(--sao-primary-strong);
}

details[data-kind='notifications'] > summary:active {
  transform: translateY(1px);
}

details[data-kind='notifications'] > summary::-webkit-details-marker {
  display: none;
}

details[data-kind='notifications'] > summary :deep(.notification-badge) {
  inset-block-start: -0.25rem;
  inset-inline-start: auto;
  inset-inline-end: -0.35rem;
}

details[data-kind='account'] > summary {
  align-items: center;
  cursor: pointer;
  display: flex;
  gap: 0.5rem;
  list-style: none;
  min-block-size: 2.25rem;
  padding: 0.25rem var(--sao-menu-icon-inset, 0.375rem);
  position: relative;
  user-select: none;
  border-radius: 0.5rem;
  color: var(--sao-muted);
  font-size: 0.875rem;
  font-weight: 600;
  transition: background 120ms ease, color 120ms ease;
}

details[data-kind='account'] > summary:hover,
details[data-kind='account'][open] > summary {
  background: var(--sao-primary-soft);
  color: var(--sao-text);
}

details[data-kind='account'] > summary::-webkit-details-marker {
  display: none;
}

details[data-kind='account'] > summary > span + span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

details[data-kind='account'] > summary > span:first-child {
  display: inline-flex;
  min-inline-size: 1.75rem;
  position: relative;
}

details[data-kind='account'] > summary > span:first-child > :is(img:not([data-badge]), span) {
  block-size: 1.75rem;
  border: 1px solid var(--sao-border);
  border-radius: 50%;
  inline-size: 1.75rem;
  object-fit: cover;
}

details[data-kind='account'] > summary > span:first-child > span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--sao-primary);
  color: #fff;
  font-size: 0.75rem;
  font-weight: 700;
}

details[data-kind='account'] > summary img[data-badge] {
  block-size: 0.8rem;
  border: 1px solid var(--sao-surface);
  border-radius: 50%;
  inset-block-end: 0;
  inset-inline-end: -0.2rem;
  inline-size: 0.8rem;
  position: absolute;
}

details > ul[role='menu'] {
  background: var(--sao-surface, #f8f8f8);
  border: 1px solid var(--sao-border, #ddd);
  border-radius: 0.65rem;
  box-shadow: 0 12px 32px rgb(9 9 11 / 14%);
  inset-block-end: calc(100% + 0.35rem);
  inset-inline-start: 0;
  inline-size: min(20rem, calc(100vw - 1.25rem));
  list-style: none;
  margin: 0;
  max-block-size: min(60dvh, calc(100dvh - 5.5rem));
  overflow: auto;
  padding: 0.35rem;
  position: absolute;
  z-index: 20;
}

details > ul[role='menu'] button {
  align-items: center;
  min-block-size: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
  justify-content: start;
  border-radius: 0.55rem;
  display: flex;
  font: inherit;
  gap: 0.5rem;
  inline-size: 100%;
  padding: 0.45rem 0.65rem;
  text-align: start;
  transform: none;
}

details > ul[role='menu'] button:hover,
details > ul[role='menu'] button:focus-visible {
  background: var(--sao-menu-hover, #e9ecef);
}

details > ul[role='menu'] [data-empty] {
  color: var(--sao-muted, #666);
  padding: 0.45rem 0.75rem;
}

details > ul[role='menu'] button > span {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  overflow: hidden;
}

details > ul[role='menu'] strong,
details > ul[role='menu'] small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

details > ul[role='menu'] strong {
  font-weight: bold;
}

details > ul[role='menu'] [data-unread='true'] {
  background: var(--sao-selection, #eaf2ff);
}
</style>
