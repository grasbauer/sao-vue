<script setup lang="ts">
import type { Locale } from '../i18n/locale'
import AuthenticatedShell from '../shell/AuthenticatedShell.vue'
import SaoShell from '../shell/SaoShell.vue'
import { useSessionGate } from './useSessionGate'

const { locale } = defineProps<{ locale: Locale }>()
const {
  answer, authenticate, bus, busy, cancelPrompt, database, databaseField, databases, dialog, error,
  identity, initialize, login, loginField, logout, notice, prompt, ready, resetBusy, resetPassword,
  serviceDisabled, services, session, submitPrompt, syncSessionLocale,
} = useSessionGate(locale)
</script>

<template>
  <SaoShell
    v-if="!identity"
    class="sao-shell--login"
    title="Sao Vue"
    :locale="locale"
  >
    <section class="sao-auth">
      <h1>Sao Vue</h1>
      <p
        v-if="error"
        role="alert"
      >
        {{ error }}
      </p>
      <template v-if="!ready">
        <p
          v-if="busy"
          role="status"
        >
          {{ locale.gettext('Loading...') }}
        </p>
        <button
          v-else
          class="sao-button"
          type="button"
          @click="initialize"
        >
          {{ locale.gettext('Retry') }}
        </button>
      </template>
      <template v-else>
        <h2>{{ locale.gettext('Login') }}</h2>
        <form @submit.prevent="authenticate()">
          <fieldset :disabled="busy">
            <label>
              {{ locale.gettext('Database') }}
              <select
                v-if="databases.length > 1 && (!database || databases.includes(database))"
                ref="databaseField"
                v-model="database"
                class="sao-input"
                required
              >
                <option
                  value=""
                  disabled
                />
                <option
                  v-for="name in databases"
                  :key="name"
                >{{ name }}</option>
              </select>
              <input
                v-else
                ref="databaseField"
                v-model="database"
                class="sao-input"
                :readonly="databases.length === 1 && database === databases[0]"
                dir="auto"
                required
              >
            </label>
            <label>
              {{ locale.gettext('User name') }}
              <input
                ref="loginField"
                v-model="login"
                class="sao-input"
                autocomplete="username"
                dir="auto"
                required
              >
            </label>
            <button
              class="sao-button sao-auth__submit"
              type="submit"
            >
              {{ locale.gettext('Login') }}
            </button>
          </fieldset>
        </form>
        <fieldset
          v-if="services.length"
          :disabled="busy || serviceDisabled"
        >
          <legend>{{ locale.gettext('Login with') }}</legend>
          <button
            v-for="service in services"
            :key="service.url"
            class="sao-button"
            type="button"
            @click="authenticate(service)"
          >
            <img
              v-if="service.icon"
              class="sao-icon"
              :src="service.icon"
              alt=""
            >
            {{ service.name }}
          </button>
          <p v-if="serviceDisabled">
            {{ locale.gettext('Disabled on localhost') }}
          </p>
        </fieldset>
      </template>
    </section>
  </SaoShell>
  <section
    v-else
    class="sao-auth sao-auth--authenticated"
  >
    <p
      v-if="error"
      role="alert"
    >
      {{ error }}
    </p>
    <template v-if="!ready">
      <p
        v-if="busy"
        role="status"
      >
        {{ locale.gettext('Loading...') }}
      </p>
      <button
        v-else
        class="sao-button"
        type="button"
        @click="initialize"
      >
        {{ locale.gettext('Retry') }}
      </button>
    </template>
    <AuthenticatedShell
      v-else
      :session="session"
      :identity="identity"
      :locale="locale"
      :bus="bus"
      @logout="void logout()"
      @locale-changed="void syncSessionLocale()"
    />
  </section>
  <dialog
    ref="dialog"
    class="sao-dialog"
    aria-labelledby="auth-challenge-title"
    @cancel.prevent="cancelPrompt"
  >
    <form
      v-if="prompt"
      @submit.prevent="submitPrompt"
    >
      <h2 id="auth-challenge-title">
        {{ 'challenge' in prompt ? prompt.challenge.message : locale.gettext('Renew session') }}
      </h2>
      <template v-if="'challenge' in prompt">
        <p
          v-if="prompt.challenge.previousAnswerRejected"
          role="alert"
        >
          {{ locale.gettext('Wrong login or password.') }}
        </p>
        <input
          v-model="answer"
          class="sao-input"
          :type="prompt.challenge.type === 'char' ? 'text' : 'password'"
          :autocomplete="prompt.challenge.name === 'password' ? 'current-password' : 'off'"
          aria-labelledby="auth-challenge-title"
          autofocus
          dir="auto"
        >
        <p
          v-if="notice"
          role="status"
        >
          {{ notice }}
        </p>
      </template>
      <button
        class="sao-button"
        type="submit"
        :disabled="resetBusy"
      >
        {{ locale.gettext('OK') }}
      </button>
      <button
        class="sao-button"
        type="button"
        @click="cancelPrompt"
      >
        {{ locale.gettext('Cancel') }}
      </button>
      <button
        v-if="'challenge' in prompt && prompt.challenge.type === 'password' && prompt.challenge.name === 'password'"
        class="sao-button"
        type="button"
        :disabled="resetBusy"
        @click="resetPassword"
      >
        {{ locale.gettext('Reset forgotten password') }}
      </button>
    </form>
  </dialog>
</template>

<style scoped>
.sao-auth {
  max-inline-size: 28rem;
}

.sao-auth:not(.sao-auth--authenticated) {
  inline-size: 100%;
  padding: clamp(1.5rem, 4vw, 2.5rem);
  border: 1px solid rgb(226 229 239 / 85%);
  border-radius: 1.25rem;
  background: rgb(255 255 255 / 92%);
  box-shadow: var(--sao-shadow);
  backdrop-filter: blur(16px);
}

.sao-auth h1 {
  margin: 0 0 0.375rem;
  font-size: 1.875rem;
  font-weight: 650;
  letter-spacing: -0.045em;
}

.sao-auth h2 {
  margin: 0 0 1.75rem;
  color: var(--sao-muted);
  font-size: 1rem;
  font-weight: 400;
}

.sao-auth label {
  display: grid;
  gap: 0.375rem;
  font-size: 0.875rem;
  font-weight: 500;
}

.sao-auth .sao-input {
  min-block-size: 2.75rem;
  font-weight: 400;
}

.sao-auth__submit {
  min-block-size: 2.75rem;
  margin-block-start: 0.5rem;
  border-color: transparent;
  background: linear-gradient(135deg, var(--sao-primary), var(--sao-primary-strong, var(--sao-primary)));
  color: #fff;
}

.sao-auth__submit:hover:not(:disabled) {
  background: color-mix(in srgb, var(--sao-primary) 85%, #000);
  color: #fff;
}

.sao-auth--authenticated {
  max-inline-size: none;
}

fieldset {
  display: grid;
  gap: 1.125rem;
  min-inline-size: 0;
  padding: 0;
  margin: 0;
  border: 0;
}

fieldset + fieldset {
  margin-block-start: 1.5rem;
  padding-block-start: 1rem;
  border-block-start: 1px solid var(--sao-border);
}

legend {
  color: var(--sao-muted);
  font-size: 0.875rem;
}

.sao-dialog form {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.sao-dialog h2 {
  flex-basis: 100%;
}
</style>
