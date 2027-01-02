<script setup lang="ts">
import { shallowRef } from 'vue'
import { SaoButton, SaoInput } from '@sao-vue/design'
import type { SessionKit } from './index'

defineOptions({ name: 'SaoAuthGate' })

const props = defineProps<{
  kit: SessionKit
  database: string
}>()
const emit = defineEmits<{ signedIn: [] }>()

const name = shallowRef('')
const password = shallowRef('')

async function submit(user?: string): Promise<void> {
  if (await props.kit.signIn(user ?? name.value, password.value)) {
    password.value = ''
    emit('signedIn')
  }
}

async function renewService(): Promise<void> {
  if (await props.kit.renewService()) emit('signedIn')
}
</script>

<template>
  <div v-if="kit.loginRequired && kit.identity">
    <p>
      Sitzung abgelaufen — als {{ kit.identity.login }} erneut bei {{ database }} anmelden.
    </p>
    <SaoButton
      v-if="kit.identity.service"
      :disabled="kit.loginBusy"
      @click="void renewService()"
    >
      {{ kit.loginBusy ? 'Anmelden …' : `Mit ${kit.identity.service} anmelden` }}
    </SaoButton>
    <form
      v-else
      @submit.prevent="void submit(kit.identity?.login)"
    >
      <label>
        Passwort
        <SaoInput
          v-model="password"
          autocomplete="current-password"
          required
          type="password"
        />
      </label>
      <SaoButton
        :disabled="kit.loginBusy"
        type="submit"
      >
        {{ kit.loginBusy ? 'Anmelden …' : 'Erneut anmelden' }}
      </SaoButton>
    </form>
    <p
      v-if="kit.loginError"
      role="alert"
    >
      {{ kit.loginError }}
    </p>
    <SaoButton @click="kit.switchUser()">
      Anderer Benutzer
    </SaoButton>
  </div>
  <form
    v-else-if="kit.loginRequired"
    @submit.prevent="void submit()"
  >
    <p>
      Bitte bei {{ database }} anmelden.
    </p>
    <label>
      Benutzer
      <SaoInput
        v-model="name"
        autocomplete="username"
        required
      />
    </label>
    <label>
      Passwort
      <SaoInput
        v-model="password"
        autocomplete="current-password"
        required
        type="password"
      />
    </label>
    <p
      v-if="kit.loginError"
      role="alert"
    >
      {{ kit.loginError }}
    </p>
    <SaoButton
      :disabled="kit.loginBusy"
      type="submit"
    >
      {{ kit.loginBusy ? 'Anmelden …' : 'Anmelden' }}
    </SaoButton>
  </form>
  <slot v-else />
</template>
