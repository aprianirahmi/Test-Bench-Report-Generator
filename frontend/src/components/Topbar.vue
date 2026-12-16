<script setup>
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useAuthStore } from '../stores/auth'
import { useRecordingStore } from '../stores/recording'
import { changePassword, listUsers } from '../services/api'
import Menu from 'primevue/menu'
import Dialog from 'primevue/dialog'
import Dropdown from 'primevue/dropdown'
import Password from 'primevue/password'
import Button from 'primevue/button'
import { useToast } from 'primevue/usetoast'

defineEmits(['toggle-sidebar'])

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()

// A recording keeps running on other pages; show it here so it is not forgotten.
const rec = useRecordingStore()
const { isRecording, sessionDialog, formattedClock, signalLost } = storeToRefs(rec)
const awayFromRecords = computed(() => route.name !== 'records')
const goToRecords = () => router.push({ name: 'records' })

const roleLabel = computed(() => {
  const role = authStore.user?.role
  if (!role) return ''
  return role.charAt(0).toUpperCase() + role.slice(1)
})

// --- Account menu (admin): change the admin or operator password ---
const toast = useToast()
const accountMenu = ref(null)
const menuItems = [{ label: 'Change Password', icon: 'pi pi-key', command: () => openPasswordDialog() }]
function toggleAccountMenu(e) {
  if (authStore.isAdmin) accountMenu.value.toggle(e)
}

const pwDialog = ref(false)
const users = ref([])
const pw = reactive({ username: '', current: '', next: '', confirm: '' })
const pwError = ref('')
const saving = ref(false)
const isSelf = computed(() => pw.username === authStore.user?.username)
const userOptions = computed(() =>
  users.value.map((u) => ({
    label: `${u.username} (${u.role})${u.username === authStore.user?.username ? ' · you' : ''}`,
    value: u.username,
    disabled: u.username !== authStore.user?.username && u.role !== 'operator',
  })),
)

async function openPasswordDialog() {
  Object.assign(pw, { username: authStore.user?.username || '', current: '', next: '', confirm: '' })
  pwError.value = ''
  pwDialog.value = true
  try {
    users.value = (await listUsers()).data || []
  } catch (e) {
    users.value = authStore.user ? [{ username: authStore.user.username, role: authStore.user.role }] : []
  }
}

async function submitPassword() {
  pwError.value = ''
  if (!pw.username) return (pwError.value = 'Choose an account.')
  if (isSelf.value && !pw.current) return (pwError.value = 'Enter your current password.')
  if (pw.next.length < 6) return (pwError.value = 'The new password needs at least 6 characters.')
  if (pw.next !== pw.confirm) return (pwError.value = 'The new passwords do not match.')
  saving.value = true
  try {
    await changePassword(pw.username, isSelf.value ? pw.current : '', pw.next)
    pwDialog.value = false
    toast.add({ severity: 'success', summary: 'Password Changed', detail: `New password saved for ${pw.username}.`, life: 4000 })
  } catch (e) {
    pwError.value = e.response?.data?.error || 'The password could not be changed.'
  } finally {
    saving.value = false
  }
}

const pageTitle = computed(() => {
  switch (route.name) {
    case 'dashboard': return 'Dashboard'
    case 'repair-job-details-search':
    case 'repair-job-details': return 'Repair Job Details'
    case 'valve-list': return 'Valve Database'
    case 'valve-details-search':
    case 'valve-details': return 'Valve Details'
    case 'repair-jobs': return 'Repair Job List'
    case 'records': return 'Test Workspace'
    case 'settings': return 'System Settings'
    case 'generate-report': return 'Generate Report'
    default: return ''
  }
})
</script>

<template>
  <header class="topbar">
    <div class="topbar-left">
      <button class="icon-btn" @click="$emit('toggle-sidebar')">
        <i class="pi pi-bars"></i>
      </button>
      <h2 class="page-title">{{ pageTitle }}</h2>
    </div>

    <div class="topbar-right">
      <button
        v-if="awayFromRecords && isRecording"
        class="rec-pill"
        :class="{ lost: signalLost }"
        :title="signalLost ? 'Recording, but no sensor values are received (PLC connection lost). Open the Test Workspace.' : 'A recording is running. Open the Test Workspace.'"
        @click="goToRecords"
      >
        <span class="rec-dot"></span>
        REC {{ formattedClock }}
        <template v-if="signalLost"> &middot; NO SIGNAL</template>
      </button>
      <button
        v-else-if="awayFromRecords && sessionDialog"
        class="rec-pill done"
        title="The recording has finished. Open the Test Workspace to save or export it."
        @click="goToRecords"
      >
        <i class="pi pi-check-circle"></i>
        Recording finished, review
      </button>
      <button class="icon-btn">
        <i class="pi pi-bell"></i>
      </button>
      <button
        type="button"
        class="profile"
        :class="{ clickable: authStore.isAdmin }"
        :title="authStore.isAdmin ? 'Account' : roleLabel"
        aria-haspopup="true"
        @click="toggleAccountMenu"
      >
        <i class="pi pi-user-circle"></i>
        <span>{{ roleLabel }}</span>
        <i v-if="authStore.isAdmin" class="pi pi-chevron-down profile-caret"></i>
      </button>
      <Menu ref="accountMenu" :model="menuItems" :popup="true" />
    </div>

    <Dialog v-model:visible="pwDialog" header="Change Password" :modal="true" :style="{ width: '26rem' }" :breakpoints="{ '600px': '92vw' }">
      <form class="pw-form" @submit.prevent="submitPassword">
        <div class="pw-field">
          <label for="pw-user">Account</label>
          <Dropdown
            v-model="pw.username"
            inputId="pw-user"
            :options="userOptions"
            optionLabel="label"
            optionValue="value"
            optionDisabled="disabled"
            class="w-full"
            @change="pw.current = ''"
          />
          <small class="pw-hint">Admin can change their own password and the operator password.</small>
        </div>
        <div v-if="isSelf" class="pw-field">
          <label for="pw-current">Current Password</label>
          <Password v-model="pw.current" inputId="pw-current" :feedback="false" toggleMask fluid autocomplete="current-password" />
        </div>
        <div class="pw-field">
          <label for="pw-new">New Password</label>
          <Password v-model="pw.next" inputId="pw-new" :feedback="false" toggleMask fluid autocomplete="new-password" />
          <small class="pw-hint">At least 6 characters.</small>
        </div>
        <div class="pw-field">
          <label for="pw-confirm">Confirm New Password</label>
          <Password v-model="pw.confirm" inputId="pw-confirm" :feedback="false" toggleMask fluid autocomplete="new-password" />
        </div>
        <p v-if="pwError" class="pw-error"><i class="pi pi-exclamation-triangle"></i> {{ pwError }}</p>
        <button type="submit" hidden></button>
      </form>
      <template #footer>
        <Button label="Cancel" text @click="pwDialog = false" />
        <Button label="Save Password" icon="pi pi-check" :loading="saving" @click="submitPassword" />
      </template>
    </Dialog>
  </header>
</template>

<style scoped>
button.profile {
  border: 0;
  background: transparent;
  font: inherit;
  cursor: default;
}
button.profile.clickable {
  cursor: pointer;
  border-radius: 6px;
  padding: 0.3rem 0.5rem;
}
button.profile.clickable:hover {
  background: rgba(255, 255, 255, 0.08);
}
.profile i.profile-caret {
  font-size: 0.7rem;
  opacity: 0.8;
}
.pw-form {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}
.pw-field {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}
.pw-field label {
  font-size: 0.82rem;
  font-weight: 600;
}
.pw-hint {
  color: var(--text-muted);
  font-size: 0.75rem;
}
.pw-error {
  margin: 0;
  color: #dc2626;
  font-size: 0.82rem;
}
.w-full {
  width: 100%;
}
.rec-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.3rem 0.7rem;
  border: 0;
  border-radius: 999px;
  background: #be090f;
  color: #fff;
  font-size: 0.78rem;
  font-weight: 700;
  font-family: Consolas, Monaco, monospace;
  cursor: pointer;
  white-space: nowrap;
}
.rec-pill.lost {
  background: #b45309;
  animation: rec-alert 0.8s infinite alternate;
}
@keyframes rec-alert {
  from { box-shadow: 0 0 0 0 rgba(180, 83, 9, 0.7); }
  to { box-shadow: 0 0 0 6px rgba(180, 83, 9, 0); }
}
.rec-pill.done {
  background: #007aa0;
  font-family: inherit;
}
.rec-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #fff;
  animation: rec-blink 1s infinite alternate;
}
@keyframes rec-blink {
  from { opacity: 0.25; }
  to { opacity: 1; }
}
.topbar {
  height: 64px;
  min-height: 64px;
  max-height: 64px;
  flex-shrink: 0;
  flex-grow: 0;
  box-sizing: border-box;
  background: var(--topbar-bg);
  border-bottom: 1px solid var(--border-color);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 1.25rem;
  position: sticky;
  top: 0;
  z-index: 10;
}
.topbar-left {
  display: flex;
  align-items: center;
  gap: 1.25rem;
}
.page-title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 600;
  color: var(--sidebar-text-active); /* Forces the text to be white/cyan depending on the theme */
  letter-spacing: -0.01em;
}
.icon-btn {
  background: none;
  border: none;
  font-size: 1.1rem;
  color: var(--sidebar-text);
  cursor: pointer;
  padding: 0.4rem;
  border-radius: 6px;
}
.icon-btn:hover {
  background: var(--sidebar-active-bg);
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 1rem;
}
.profile {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--sidebar-text-active);
  font-weight: 500;
}
.profile i {
  font-size: 1.6rem;
}
</style>