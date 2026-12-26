<script setup lang="ts">
/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { computed } from 'vue'
import { notificationBadgeText } from './notification-menu'

const props = withDefaults(defineProps<{
  count: number
  visible?: boolean
}>(), { visible: true })

const text = computed(() => notificationBadgeText(props.count))
</script>

<template>
  <span
    v-if="visible && count > 0"
    class="notification-badge"
  >{{ text }}</span>
</template>

<style scoped>
.notification-badge {
  background: var(--sao-info);
  border-radius: 10px;
  color: #fff;
  font-size: smaller;
  inset-block-start: 0;
  inset-inline-start: 0;
  min-block-size: 1.25rem;
  min-inline-size: 1.25rem;
  padding: 0.2em;
  position: absolute;
  text-align: center;
  white-space: nowrap;
  z-index: 100;
}
</style>
