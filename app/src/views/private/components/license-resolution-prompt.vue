<script setup lang="ts">
import { useCookies } from '@vueuse/integrations/useCookies';
import { storeToRefs } from 'pinia';
import { computed, ref, watch } from 'vue';
import LicenseResolutionDialog from '@/modules/settings/routes/license/components/license-resolution-dialog.vue';
import { useLicenseStore } from '@/stores/license';
import { useUserStore } from '@/stores/user';

const userStore = useUserStore();
const licenseStore = useLicenseStore();
const { info, pendingResolution, downgradeReason, isLocked, isCoreGrace } = storeToRefs(licenseStore);

const cookies = useCookies(['license-resolution-acknowledged']);

// Mirrors the key written by LicenseResolutionDialog
const acknowledgeKey = computed(() => {
	const name = info.value?.name ?? '';
	const boundary = info.value?.expires_at ?? info.value?.renews_at ?? '';
	return `${name}:${boundary}`;
});

const acknowledged = ref<string | null>(cookies.get('license-resolution-acknowledged') ?? null);

const isGracePrompt = computed(
	() => info.value?.status === 'grace' && !isCoreGrace.value && (pendingResolution.value?.length ?? 0) > 0,
);

// Downgrade acknowledgement clears server-side after resolve()
const isDowngradePrompt = computed(() => downgradeReason.value !== null && !isLocked.value);

// Core grace can be resolved later from Settings > License, so its downgrade prompt is dismissible
const coreGraceDowngradeDismissed = ref(false);

const open = computed({
	get: () => {
		if (!userStore.isAdmin) return false;
		if (isDowngradePrompt.value) return !(isCoreGrace.value && coreGraceDowngradeDismissed.value);
		if (isGracePrompt.value) return acknowledged.value !== acknowledgeKey.value;
		return false;
	},
	set: (value) => {
		if (value === false && isGracePrompt.value) acknowledged.value = acknowledgeKey.value;
		if (value === false && isDowngradePrompt.value && isCoreGrace.value) coreGraceDowngradeDismissed.value = true;
	},
});

// Clear the grace acknowledgement when grace ends so a future grace event re-prompts.
// Without this, a Core license (constant expires_at: -1) acknowledged once would stay
// dismissed forever across repeated violations, since acknowledgeKey would never change.
watch(
	() => info.value?.status,
	(newStatus, oldStatus) => {
		if (oldStatus === 'grace' && newStatus !== 'grace') {
			cookies.remove('license-resolution-acknowledged', { path: '/' });
			acknowledged.value = null;
		}
	},
);

// Lazily hydrate pendingResolution when an admin lands in the grace state, so the
// modal has the violation list to render. Skips if already loaded or non-admin.
watch(
	() => info.value?.status,
	(status) => {
		if (status === 'grace' && userStore.isAdmin && pendingResolution.value === null) {
			licenseStore.hydratePendingResolution();
		}
	},
	{ immediate: true },
);
</script>

<template>
	<LicenseResolutionDialog v-model="open" />
</template>
