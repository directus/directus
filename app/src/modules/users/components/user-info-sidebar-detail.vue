<script setup lang="ts">
import type { User } from '@directus/types';
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import VIcon from '@/components/v-icon/v-icon.vue';
import { useClipboard } from '@/composables/use-clipboard';
import { localizedFormat } from '@/utils/localized-format';
import SidebarDetail from '@/views/private/components/sidebar-detail.vue';

const props = defineProps<{
	user: User | null;
	isNew?: boolean;
}>();

const { t } = useI18n();

const { isCopySupported, copyToClipboard } = useClipboard();

const lastAccessDate = ref('');

watch(
	[() => props.user, () => props.isNew],
	async () => {
		if (!props.user) return;

		if (props.user.last_access) {
			lastAccessDate.value = localizedFormat(new Date(props.user.last_access), String(t('date-fns_date_short')));
		}
	},
	{ immediate: true },
);
</script>

<template>
	<SidebarDetail id="user-info" icon="info" :title="$t('information')">
		<dl v-if="isNew === false && user">
			<div v-if="user.id" class="description-list">
				<dt>{{ $t('key') }}</dt>
				<dd>{{ user.id }}</dd>
				<VIcon
					v-if="isCopySupported"
					name="content_copy"
					small
					clickable
					class="clipboard-icon"
					:aria-label="$t('copy_id')"
					@click="copyToClipboard(user.id)"
				/>
			</div>
			<div v-if="user.last_page">
				<dt>{{ $t('last_page') }}</dt>
				<dd>
					<RouterLink :to="user.last_page">{{ user.last_page }}</RouterLink>
				</dd>
			</div>
			<div v-if="user.last_access">
				<dt>{{ $t('last_access') }}</dt>
				<dd>{{ lastAccessDate }}</dd>
			</div>
		</dl>
	</SidebarDetail>
</template>

<style lang="scss" scoped>
.v-divider {
	margin: 1.125rem 0;
}

.description-list {
	display: flex;
	align-items: center;

	.clipboard-icon {
		--v-icon-color: var(--theme--foreground-subdued);
		--v-icon-color-hover: var(--theme--foreground);

		margin-inline-start: 0.25rem;
	}
}
</style>
