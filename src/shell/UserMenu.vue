<script setup lang="ts">
/* global HTMLDetailsElement */
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { ref } from 'vue'
import { english } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { IconFactory } from './icons'
import type { UserNotification } from './notification-menu'
import { sizedAvatarUrl } from './assets'
import NotificationBadge from './NotificationBadge.vue'
import ResolvedIcon from './ResolvedIcon.vue'
import SaoIcon from './SaoIcon.vue'

withDefaults(defineProps<{
  status: string
  kind?: 'account' | 'notifications' | 'combined'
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
  kind: 'combined',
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
    :class="kind === 'notifications' ? 'sao-notifications-menu' : 'sao-user-menu'"
    data-sao-dropdown="true"
    @toggle="opened"
  >
    <summary
      :class="kind === 'notifications' ? 'sao-button sao-navbar__button sao-notifications-menu__summary' : 'sao-user-menu__summary'"
      :title="status"
      :aria-label="kind === 'notifications' ? status : undefined"
    >
      <NotificationBadge
        v-if="kind !== 'account'"
        :count="notificationCount"
        :visible="notificationBadgeVisible"
      />
      <SaoIcon
        v-if="kind === 'notifications'"
        name="tryton-notification"
      />
      <span
        v-else
        class="sao-user-menu__avatars"
      >
        <img
          v-if="avatarUrl"
          class="sao-user-menu__avatar"
          :src="sizedAvatarUrl(avatarUrl, 30)"
          alt=""
        >
        <span
          v-else
          class="sao-user-menu__avatar sao-user-menu__avatar--placeholder"
          aria-hidden="true"
        >{{ status.trim().charAt(0).toUpperCase() }}</span>
        <img
          v-if="avatarBadgeUrl"
          class="sao-user-menu__badge"
          :src="sizedAvatarUrl(avatarBadgeUrl, 15)"
          alt=""
        >
      </span>
      <span
        v-if="kind !== 'notifications'"
        class="sao-user-menu__status"
      >{{ status }}</span>
    </summary>
    <ul
      class="sao-user-menu__items notification-menu"
      role="menu"
    >
      <li
        v-if="kind !== 'account' && notificationsLoading"
        class="notification-menu__empty"
        role="presentation"
      >
        {{ locale.gettext('Loading...') }}
      </li>
      <li
        v-else-if="kind !== 'account' && notifications && !notifications.length"
        class="notification-menu__empty"
        role="presentation"
      >
        {{ locale.gettext('No notifications at this time') }}
      </li>
      <template v-else-if="kind !== 'account'">
        <li
          v-for="notification in notifications ?? []"
          :key="notification.id"
          class="notification-item"
          :class="{ 'notification-unread': notification.unread }"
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
            <span class="notification-item__body">
              <span
                class="notification-label"
                :title="notification.label"
              >{{ notification.label }}</span>
              <span
                class="notification-description"
                :title="notification.description"
              >{{ notification.description }}</span>
            </span>
          </button>
        </li>
        <li
          v-if="kind === 'combined' && notifications?.length"
          class="notification-item notification-action"
          role="presentation"
        >
          <button
            type="button"
            role="menuitem"
            :aria-label="locale.gettext('All Notifications...')"
            :title="locale.gettext('All Notifications...')"
            @click="activateAll"
          >
            <span
              class="notification-caret"
              aria-hidden="true"
            />
          </button>
        </li>
      </template>
      <li
        v-if="kind === 'notifications'"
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
        v-if="kind === 'combined'"
        class="notification-menu__divider"
        role="separator"
      />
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
.sao-user-menu,
.sao-notifications-menu,
.sao-notifications-menu__summary {
  position: relative;
}

.sao-notifications-menu__summary {
  list-style: none;
}

.sao-notifications-menu__summary::-webkit-details-marker {
  display: none;
}

.sao-notifications-menu__summary :deep(.notification-badge) {
  inset-block-start: -0.25rem;
  inset-inline-start: auto;
  inset-inline-end: -0.35rem;
}

.sao-user-menu__summary {
  align-items: center;
  cursor: pointer;
  display: flex;
  gap: 0.5rem;
  list-style: none;
  max-inline-size: 18rem;
  padding: 0.25rem 0.5rem;
  position: relative;
  user-select: none;
  border-radius: 0.5rem;
  color: var(--sao-muted);
  font-size: 0.875rem;
  font-weight: 600;
  transition: background 120ms ease, color 120ms ease;
}

.sao-user-menu__summary:hover,
.sao-user-menu[open] > .sao-user-menu__summary {
  background: var(--sao-primary-soft);
  color: var(--sao-text);
}

.sao-user-menu__summary::-webkit-details-marker {
  display: none;
}

.sao-user-menu__status {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sao-user-menu__avatars {
  display: inline-flex;
  min-inline-size: 1.75rem;
  position: relative;
}

.sao-user-menu__avatar {
  block-size: 1.75rem;
  border: 1px solid var(--sao-border);
  border-radius: 50%;
  inline-size: 1.75rem;
  object-fit: cover;
}

.sao-user-menu__avatar--placeholder {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--sao-primary);
  color: #fff;
  font-size: 0.75rem;
  font-weight: 700;
}

.sao-user-menu__badge {
  block-size: 0.8rem;
  border: 1px solid var(--sao-surface);
  border-radius: 50%;
  inset-block-end: 0;
  inset-inline-end: -0.2rem;
  inline-size: 0.8rem;
  position: absolute;
}

.sao-user-menu__items {
  background: var(--sao-surface, #f8f8f8);
  border: 1px solid var(--sao-border, #ddd);
  border-radius: 0.65rem;
  box-shadow: 0 12px 32px rgb(9 9 11 / 14%);
  inset-inline-end: 0;
  list-style: none;
  margin: 0.35rem 0 0;
  min-inline-size: 12rem;
  padding: 0.35rem;
  position: absolute;
  z-index: 20;
}

@media (min-width: 48rem) {
  .sao-user-menu__items {
    inline-size: 20rem;
  }
}

.sao-user-menu__items button {
  align-items: center;
  background: transparent;
  border: 0;
  border-radius: 0.55rem;
  display: flex;
  font: inherit;
  gap: 0.5rem;
  inline-size: 100%;
  padding: 0.45rem 0.65rem;
  text-align: start;
}

.sao-user-menu__items button:hover,
.sao-user-menu__items button:focus-visible {
  background: var(--sao-menu-hover, #e9ecef);
}

.notification-menu__empty {
  color: var(--sao-muted, #666);
  padding: 0.45rem 0.75rem;
}

.notification-menu__divider {
  border-block-start: 1px solid var(--sao-border, #ddd);
  margin: 0.25rem 0;
}

.notification-item__body {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  overflow: hidden;
}

.notification-label,
.notification-description {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notification-label {
  font-weight: bold;
}

.notification-unread {
  background: var(--sao-selection, #eaf2ff);
}

.notification-action {
  margin: 0.3rem 0;
}

.notification-action button {
  background: var(--sao-menu-hover, #e9ecef);
  justify-content: center;
}

.notification-caret {
  border-block-end: 0.3rem solid transparent;
  border-block-start: 0.3rem solid transparent;
  border-inline-end: 0.3rem solid currentcolor;
  display: inline-block;
}
</style>
