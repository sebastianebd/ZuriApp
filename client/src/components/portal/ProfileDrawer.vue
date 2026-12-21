<template>
  <div
    class="profile-drawer-wrapper"
    :class="{ show: modelValue }"
    data-test="profile-drawer"
  >
    <div
      v-if="modelValue"
      class="drawer-backdrop"
      @click.self="close"
    >
      <div class="drawer-content">
        <div class="drawer-header">
          <h2 class="drawer-title">Mi Perfil</h2>
          <button
            type="button"
            class="drawer-close"
            aria-label="Close"
            @click="close"
          >
            <i class="bi bi-x-lg"></i>
          </button>
        </div>

        <!-- User Card -->
        <div class="profile-card">
          <div class="profile-top">
            <div class="avatar">
              {{ userInitials }}
            </div>
            <div class="profile-info">
              <h3 class="profile-name" data-test="profile-fullname">
                {{ user?.fullName || `${user?.firstName} ${user?.lastName}` }}
              </h3>
              <span class="profile-contract" data-test="profile-contract">
                {{ user?.contractType }}
              </span>
            </div>
          </div>

          <div class="profile-grid">
            <div class="profile-field">
              <span class="field-label">RUT</span>
              <strong class="field-value" data-test="profile-rut">{{ user?.rut }}</strong>
            </div>
            <div class="profile-field">
              <span class="field-label">Cargo</span>
              <strong class="field-value" data-test="profile-position">{{ user?.positionName }}</strong>
            </div>
            <div class="profile-field">
              <span class="field-label">Estamento</span>
              <strong class="field-value">{{ user?.estamento }}</strong>
            </div>
            <div class="profile-field">
              <span class="field-label">Teléfono</span>
              <strong class="field-value">{{ user?.phone }}</strong>
            </div>
          </div>
        </div>

        <!-- Preferencias -->
        <div class="prefs-section">
          <h3 class="prefs-title">Preferencias de notificación</h3>

          <div class="prefs-list">
            <!-- Notificaciones Push Nativas (4 estados async) -->
            <div class="pref-row pref-row--stacked" data-test="push-notifications-section">
              <div class="pref-row-main">
                <div class="pref-text">
                  <label
                    class="pref-label"
                    for="pushNotificationsSwitch"
                  >
                    Notificaciones en este dispositivo
                  </label>
                  <span v-if="pushStore.isLoading" class="pref-desc" data-test="push-status-loading">
                    Actualizando notificaciones...
                  </span>
                  <span
                    v-else-if="!pushStore.isSupported"
                    class="pref-desc"
                    data-test="push-status-unsupported"
                  >
                    Este navegador no soporta notificaciones push nativas
                  </span>
                  <span
                    v-else-if="pushStore.permission === 'denied'"
                    class="pref-desc pref-desc--warning"
                    data-test="push-status-denied"
                  >
                    Bloqueadas en el navegador. Habilítalas en la configuración del sitio.
                  </span>
                  <span
                    v-else-if="pushStore.isSubscribed"
                    class="pref-desc pref-desc--success"
                    data-test="push-status-success"
                  >
                    Activas en este dispositivo
                  </span>
                  <span v-else class="pref-desc" data-test="push-status-empty">
                    Activa avisos nativos para cambios de turno y convocatorias
                  </span>
                </div>

                <div class="pref-control">
                  <span
                    v-if="pushStore.isLoading"
                    class="spinner-border spinner-border-sm text-primary"
                    role="status"
                    aria-label="Cargando"
                  ></span>
                  <input
                    v-else
                    id="pushNotificationsSwitch"
                    class="form-check-input toggle-switch"
                    type="checkbox"
                    role="switch"
                    :checked="pushStore.isSubscribed"
                    :disabled="!pushStore.isSupported || pushStore.permission === 'denied'"
                    data-test="push-notifications-switch"
                    @change="togglePushNotifications(($event.target as HTMLInputElement).checked)"
                  />
                </div>
              </div>

              <div
                v-if="pushStore.error"
                class="pref-error"
                role="alert"
                data-test="push-status-error"
              >
                <i class="bi bi-exclamation-triangle-fill me-1"></i>
                <span>{{ pushStore.error }}</span>
              </div>
            </div>

            <!-- Cambios y cancelaciones de turno -->
            <div class="pref-row">
              <div class="pref-text">
                <label
                  class="pref-label"
                  for="shiftChangesSwitch"
                >
                  Cambios y cancelaciones de turno
                </label>
                <span class="pref-desc">
                  Avisos nativos cuando se modifica o cancela un turno asignado
                </span>
              </div>
              <input
                id="shiftChangesSwitch"
                class="form-check-input toggle-switch"
                type="checkbox"
                role="switch"
                :checked="isShiftChangesEnabled"
                data-test="shift-changes-switch"
                @change="togglePreference('shiftChanges', ($event.target as HTMLInputElement).checked)"
              />
            </div>

            <!-- Recordatorio diario de turnos -->
            <div class="pref-row">
              <div class="pref-text">
                <label
                  class="pref-label"
                  for="shiftRemindersSwitch"
                >
                  Recordatorio de próximo turno
                </label>
                <span class="pref-desc">
                  Aviso diario a las 18:00 hrs cuando tienes turno al día siguiente
                </span>
              </div>
              <input
                id="shiftRemindersSwitch"
                class="form-check-input toggle-switch"
                type="checkbox"
                role="switch"
                :checked="isShiftRemindersEnabled"
                data-test="shift-reminders-switch"
                @change="togglePreference('shiftReminders', ($event.target as HTMLInputElement).checked)"
              />
            </div>

            <!-- Convocatorias de Bolsa de Reemplazos -->
            <div class="pref-row">
              <div class="pref-text">
                <label
                  class="pref-label"
                  for="openCallsSwitch"
                >
                  Convocatorias de bolsa de reemplazos
                </label>
                <span class="pref-desc">
                  Recibir avisos de nuevas ofertas y resultados de postulación
                </span>
              </div>
              <input
                id="openCallsSwitch"
                class="form-check-input toggle-switch"
                type="checkbox"
                role="switch"
                :checked="isOpenCallsEnabled"
                data-test="open-calls-switch"
                @change="togglePreference('openCallsEnabled', ($event.target as HTMLInputElement).checked)"
              />
            </div>

            <!-- Horario silencioso -->
            <div class="pref-row">
              <div class="pref-text">
                <label
                  class="pref-label"
                  for="quietHoursSwitch"
                >
                  Horario silencioso anti-fatiga
                </label>
                <span class="pref-desc">
                  No recibir alertas de bolsa entre 22:00 y 07:00 hrs
                </span>
              </div>
              <input
                id="quietHoursSwitch"
                class="form-check-input toggle-switch"
                type="checkbox"
                role="switch"
                :checked="isQuietHoursEnabled"
                data-test="quiet-hours-switch"
                @change="toggleQuietHours(($event.target as HTMLInputElement).checked)"
              />
            </div>
          </div>

          <div
            v-if="prefError"
            class="pref-error mt-2"
            role="alert"
            data-test="pref-error"
          >
            {{ prefError }}
          </div>
        </div>

        <!-- Botón de Cerrar Sesión -->
        <div class="logout-section">
          <button
            type="button"
            class="logout-btn"
            data-test="logout-btn"
            @click="handleLogout"
          >
            <i class="bi bi-box-arrow-right me-2"></i>
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { usePortalStore } from '@/stores/portal.store'
import { usePushNotificationStore } from '@/stores/push-notification.store'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
}>()

const router = useRouter()
const portalStore = usePortalStore()
const pushStore = usePushNotificationStore()
const prefError = ref<string | null>(null)

const user = computed(() => portalStore.user)

const userInitials = computed(() => {
  if (!user.value) return 'U'
  const first = user.value.firstName?.[0] || ''
  const last = user.value.lastName?.[0] || ''
  return (first + last).toUpperCase() || 'U'
})

const isShiftChangesEnabled = computed(() => {
  return user.value?.notificationPreferences?.shiftChanges ?? true
})

const isShiftRemindersEnabled = computed(() => {
  return user.value?.notificationPreferences?.shiftReminders ?? true
})

const isOpenCallsEnabled = computed(() => {
  return user.value?.notificationPreferences?.openCallsEnabled ?? true
})

const isQuietHoursEnabled = computed(() => {
  return user.value?.notificationPreferences?.quietHours?.enabled ?? true
})

onMounted(() => {
  if (props.modelValue) {
    void pushStore.init()
  }
})

watch(
  () => props.modelValue,
  (isOpen) => {
    if (isOpen) {
      prefError.value = null
      void pushStore.init()
    }
  }
)

function close() {
  emit('update:modelValue', false)
}

async function togglePushNotifications(enabled: boolean) {
  if (enabled) {
    await pushStore.subscribe()
  } else {
    await pushStore.unsubscribe()
  }
}

async function togglePreference(
  key: 'shiftChanges' | 'shiftReminders' | 'openCallsEnabled',
  enabled: boolean
) {
  prefError.value = null
  try {
    await portalStore.updatePreferences({ [key]: enabled })
  } catch {
    prefError.value = 'No se pudo guardar tu preferencia. Intenta nuevamente.'
  }
}

async function toggleQuietHours(enabled: boolean) {
  prefError.value = null
  try {
    await portalStore.updatePreferences({
      quietHours: {
        enabled,
        start: '22:00',
        end: '07:00',
      },
    })
  } catch {
    prefError.value = 'No se pudo actualizar el horario silencioso. Intenta nuevamente.'
  }
}

async function handleLogout() {
  await portalStore.logout()
  close()
  if (router) {
    router.push({ name: 'portal-login' })
  }
}
</script>

<style scoped lang="scss">
@use '@/assets/styles/portal-theme' as t;

.drawer-backdrop {
  position: fixed;
  top: 0;
  left: 0;
  width: 100vw;
  height: 100vh;
  background-color: t.$zuri-backdrop;
  z-index: 1060;
  display: flex;
  justify-content: center;
  align-items: flex-start;
}

.drawer-content {
  background: t.$zuri-surface-raised;
  width: 100%;
  max-width: t.$portal-max-width;
  border-bottom-left-radius: t.$radius-sheet;
  border-bottom-right-radius: t.$radius-sheet;
  padding: t.$space-5 t.$space-4;
  box-shadow: t.$shadow-xl;
  max-height: 85vh;
  overflow-y: auto;
  animation: slideDown 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}

@keyframes slideDown {
  from { transform: translateY(-100%); }
  to   { transform: translateY(0); }
}

// --- Header ---
.drawer-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: t.$space-6;
  padding-bottom: t.$space-4;
  border-bottom: 1px solid t.$zuri-divider;
}

.drawer-title {
  font-size: t.$font-size-lg;
  font-weight: t.$font-weight-bold;
  color: t.$zuri-text-heading;
  margin: 0;
}

.drawer-close {
  width: 32px;
  height: 32px;
  border: none;
  background: t.$zuri-surface;
  border-radius: t.$radius-sm;
  display: flex;
  align-items: center;
  justify-content: center;
  color: t.$zuri-text-muted;
  cursor: pointer;
  transition: all t.$transition-base;

  &:hover {
    background: t.$zuri-danger-subtle;
    color: t.$zuri-danger;
  }
}

// --- Profile Card ---
.profile-card {
  background: t.$zuri-surface;
  border-radius: t.$radius-lg;
  padding: t.$space-4;
  margin-bottom: t.$space-5;
}

.profile-top {
  display: flex;
  align-items: center;
  gap: t.$space-3;
  margin-bottom: t.$space-4;
}

.avatar {
  width: 48px;
  height: 48px;
  border-radius: t.$radius-md;
  background: t.$zuri-brand;
  color: #ffffff;
  font-weight: t.$font-weight-bold;
  font-size: t.$font-size-lg;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.profile-info {
  display: flex;
  flex-direction: column;
}

.profile-name {
  font-size: t.$font-size-base;
  font-weight: t.$font-weight-bold;
  color: t.$zuri-text-heading;
  margin: 0 0 t.$space-1;
}

.profile-contract {
  font-size: t.$font-size-xs;
  font-weight: t.$font-weight-semi;
  color: t.$zuri-brand;
  background: t.$zuri-accent-subtle;
  padding: 1px t.$space-2;
  border-radius: t.$radius-xs;
  display: inline-block;
  width: fit-content;
}

.profile-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: t.$space-3;
  padding-top: t.$space-3;
  border-top: 1px solid t.$zuri-divider;
}

.profile-field {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.field-label {
  font-size: t.$font-size-xs;
  color: t.$zuri-text-subtle;
  letter-spacing: t.$letter-spacing-wide;
}

.field-value {
  font-size: t.$font-size-sm;
  font-weight: t.$font-weight-medium;
  color: t.$zuri-text-heading;
}

// --- Preferences ---
.prefs-section {
  margin-bottom: t.$space-6;
}

.prefs-title {
  font-size: t.$font-size-sm;
  font-weight: t.$font-weight-semi;
  color: t.$zuri-text-heading;
  margin: 0 0 t.$space-3;
}

.prefs-list {
  display: flex;
  flex-direction: column;
  gap: t.$space-2;
}

.pref-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: t.$space-3 t.$space-4;
  background: t.$zuri-surface;
  border-radius: t.$radius-md;

  &--stacked {
    flex-direction: column;
    align-items: stretch;
    gap: t.$space-2;
  }
}

.pref-row-main {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}

.pref-control {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
}

.pref-text {
  flex: 1;
  margin-right: t.$space-3;
}

.pref-label {
  display: block;
  font-size: t.$font-size-sm;
  font-weight: t.$font-weight-semi;
  color: t.$zuri-text-heading;
  cursor: pointer;
  margin: 0 0 2px;
}

.pref-desc {
  display: block;
  font-size: t.$font-size-xs;
  color: t.$zuri-text-muted;

  &--success {
    color: t.$zuri-brand;
    font-weight: t.$font-weight-medium;
  }

  &--warning {
    color: t.$zuri-warning;
  }
}

.pref-error {
  font-size: t.$font-size-xs;
  color: t.$zuri-danger;
  background: t.$zuri-danger-subtle;
  padding: t.$space-2 t.$space-3;
  border-radius: t.$radius-sm;
}

.toggle-switch {
  width: 44px;
  height: 24px;
  cursor: pointer;
  border-color: t.$zuri-border;

  &:checked {
    background-color: t.$zuri-brand;
    border-color: t.$zuri-brand;
  }

  &:focus {
    box-shadow: 0 0 0 3px rgba(27, 73, 101, 0.15);
  }
}

// --- Logout ---
.logout-section {
  padding-top: t.$space-4;
  border-top: 1px solid t.$zuri-divider;
}

.logout-btn {
  width: 100%;
  padding: t.$space-3;
  font-size: t.$font-size-sm;
  font-weight: t.$font-weight-semi;
  color: t.$zuri-danger;
  background: transparent;
  border: 1.5px solid t.$zuri-danger;
  border-radius: t.$radius-md;
  cursor: pointer;
  transition: all t.$transition-base;

  &:hover {
    background: t.$zuri-danger;
    color: #ffffff;
  }

  &:active {
    transform: scale(0.98);
  }
}
</style>
