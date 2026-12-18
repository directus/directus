<script setup lang="ts">
import { AI_ALLOWED_MIME_TYPES } from '@directus/ai';
import { useDropZone, useScroll } from '@vueuse/core';
import { computed, nextTick, onMounted, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { pendingAskUser, useAskUserTool } from '../composables/use-ask-user-tool';
import { useContextStaging } from '../composables/use-context-staging';
import { useAiStore } from '../stores/use-ai';
import AiHeader from './ai-header.vue';
import AiInput from './ai-input.vue';
import AiMessageList from './ai-message-list.vue';
import AiAskUser from './parts/ai-ask-user.vue';
import VButton from '@/components/v-button.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VInfo from '@/components/v-info.vue';
import VNotice from '@/components/v-notice.vue';
import { useUserStore } from '@/stores/user';
import { notify } from '@/utils/notify';

const { t } = useI18n();
const aiStore = useAiStore();
const { stageLocalFiles } = useContextStaging();
const userStore = useUserStore();
const allowedMimeTypes = new Set<string>(AI_ALLOWED_MIME_TYPES);

useAskUserTool();

const hasProviders = computed(() => aiStore.models.length > 0);

const emptyState = computed(() => {
	if (!hasProviders.value && userStore.isAdmin) {
		return {
			title: 'ai.setup_ai_assistant',
			description: 'ai.setup_ai_assistant_admin_description',
			showSettings: true,
		};
	}

	if (!hasProviders.value) {
		return {
			title: 'ai.setup_ai_assistant',
			description: 'ai.setup_ai_assistant_user_description',
			showSettings: false,
		};
	}

	if (aiStore.messages.length === 0) {
		return {
			title: 'ai.build_with_assistant',
			description: 'ai.responses_may_be_inaccurate',
			showSettings: false,
		};
	}

	return null;
});

const conversationRef = useTemplateRef<HTMLElement>('conversation');
const messagesContainerRef = useTemplateRef<HTMLElement>('messages-container');

const { isOverDropZone: dragging } = useDropZone(conversationRef, {
	dataTypes: (types) => aiStore.supportsFileUpload && types.some((t) => allowedMimeTypes.has(t)),
	onDrop(files) {
		if (!files) return;

		const accepted = files.filter((f) => allowedMimeTypes.has(f.type));

		if (accepted.length < files.length) {
			notify({ title: t('ai.unsupported_file_type'), type: 'warning' });
		}

		if (accepted.length > 0) {
			stageLocalFiles(accepted);
		}

		aiStore.focusInput();
	},
	multiple: true,
	preventDefaultForUnhandled: true,
});

const { arrivedState } = useScroll(messagesContainerRef);

const showScrollButton = computed(() => {
	return aiStore.messages.length > 0 && !arrivedState.bottom;
});

onMounted(() => {
	nextTick(() => {
		scrollToBottom('instant');
	});
});

aiStore.onSubmit(() => {
	scrollToBottom('smooth');
});

function scrollToBottom(behavior: ScrollBehavior = 'smooth') {
	const el = messagesContainerRef.value;

	if (el) {
		el.scrollTo({ top: el.scrollHeight, behavior });
	}
}
</script>

<template>
	<div ref="conversation" class="ai-conversation">
		<AiHeader v-if="hasProviders" />

		<div ref="messages-container" class="messages-container">
			<AiMessageList :messages="aiStore.messages" :status="aiStore.status" />

			<VInfo v-if="emptyState" icon="magic_button" type="primary" :title="$t(emptyState.title)" class="empty-state">
				{{ $t(emptyState.description) }}
				<template v-if="emptyState.showSettings" #append>
					<VButton :to="{ name: 'settings-ai' }">{{ $t('ai.go_to_settings') }}</VButton>
				</template>
			</VInfo>

			<VNotice v-if="aiStore.error" multiline type="danger" class="error-notice">
				<template #title>
					{{ $t('ai.error') }}
				</template>

				<p class="error-message">{{ aiStore.error?.message ?? $t('ai.unknown_error') }}</p>

				<div class="error-buttons-container">
					<VButton outlined class="retry-button" x-small danger @click="aiStore.retry()">
						<VIcon name="refresh" x-small />
						{{ $t('retry') }}
					</VButton>
					<VButton class="clear-button" outlined x-small danger @click="aiStore.reset()">
						{{ $t('ai.clear_conversation') }}
					</VButton>
				</div>
			</VNotice>

			<div id="scroll-anchor"></div>
		</div>

		<div v-if="hasProviders" class="input-container">
			<div v-show="showScrollButton" class="scroll-to-bottom-container">
				<VButton
					icon
					secondary
					x-small
					class="scroll-to-bottom-btn"
					:aria-label="$t('aria.scroll_to_bottom')"
					@click="scrollToBottom('smooth')"
				>
					<VIcon small name="arrow_downward" />
				</VButton>
			</div>

			<AiAskUser v-if="pendingAskUser" />
			<AiInput v-else />
		</div>

		<div v-if="dragging" class="drop-overlay">
			<VIcon class="upload-icon" x-large name="file_upload" />
			<p class="type-label">{{ $t('drop_to_upload') }}</p>
		</div>
	</div>
</template>

<style scoped>
.error-notice {
	margin-block-end: 0.8125rem;
	max-inline-size: 100%;
	overflow: hidden;
}

.ai-conversation {
	display: flex;
	flex-direction: column;
	flex: 1;
	min-block-size: 0;
	block-size: 100%;
	position: relative;
}

.messages-container {
	position: relative;
	flex: 1;
	overflow-y: auto;
	min-block-size: 0;
}

.messages-container > * {
	overflow-anchor: none;
}

#scroll-anchor {
	overflow-anchor: auto;
	block-size: 0.0625rem;
}

.input-container {
	flex-shrink: 0;
	position: relative;
}

.error-message {
	margin-block-end: 0.8125rem;
	font-size: 0.6875rem;
	inline-size: 100%;
	max-inline-size: 100%;
	overflow-wrap: break-word;
}

.error-buttons-container {
	display: flex;
	flex-wrap: wrap;
	gap: 0.8125rem;

	margin-block-start: 0.8125rem;
	align-items: center;

	.v-icon {
		margin-inline-end: 0.1875rem;
	}
}

.empty-state {
	margin-block-start: 30%;
}

.scroll-to-bottom-container {
	position: absolute;
	inset-block-start: -2rem;
	inset-inline-start: 50%;
	translate: -50% 0;
	z-index: 4;
	margin-block-start: auto;
	display: flex;
	justify-content: center;
	pointer-events: none;
}

.scroll-to-bottom-btn :deep(.button) {
	box-shadow: 0 0 8px rgb(0 0 0 / 0.15);
	pointer-events: all;
}

.drop-overlay {
	position: absolute;
	inset: 0;
	z-index: 100;
	background-color: var(--theme--primary-background);
	border: var(--theme--border-width) dashed var(--theme--primary);
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	color: var(--theme--primary);
	pointer-events: none;

	.upload-icon {
		margin-block-end: 0.6875rem;
	}
}
</style>
