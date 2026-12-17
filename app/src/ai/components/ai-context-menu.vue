<script setup lang="ts">
import { AI_ALLOWED_MIME_TYPES } from '@directus/ai';
import formatTitle from '@directus/format-title';
import { computed, nextTick, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useContextStaging } from '../composables/use-context-staging';
import { usePrompts } from '../composables/use-prompts';
import { useSearchFilter } from '../composables/use-search-filter';
import { useAiStore } from '../stores/use-ai';
import type { MCPPrompt } from '../types';
import AiContextMenuItem from './ai-context-menu/context-menu-item.vue';
import AiContextListView from './ai-context-menu/list-view.vue';
import AiPromptVariablesModal from './ai-prompt-variables-modal.vue';
import VButton from '@/components/v-button.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VInput from '@/components/v-input.vue';
import VMenu from '@/components/v-menu.vue';
import { useCollectionsStore } from '@/stores/collections';
import { useServerStore } from '@/stores/server';
import { useSettingsStore } from '@/stores/settings';
import type { Collection } from '@/types/collections';
import { notify } from '@/utils/notify';
import DrawerCollection from '@/views/private/components/drawer-collection.vue';
import DrawerFiles from '@/views/private/components/drawer-files.vue';

const { t } = useI18n();
const serverStore = useServerStore();
const settingsStore = useSettingsStore();
const collectionsStore = useCollectionsStore();
const { fetchPrompts, extractVariables } = usePrompts();
const aiStore = useAiStore();
const { stagePrompt, stageItems, stageFiles, stageLocalFiles } = useContextStaging();

const prompts = ref<MCPPrompt[]>([]);
const loading = ref(false);
const searchQuery = ref('');
const showVariablesModal = ref(false);
const selectedPrompt = ref<MCPPrompt | null>(null);
const selectedPromptVariables = ref<string[]>([]);
const mainMenuOpen = ref(false);

const showItemDrawer = ref(false);
const selectedCollection = ref<string | null>(null);
const searchInputRef = ref<InstanceType<typeof VInput> | null>(null);
const showFileDrawer = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

const openListType = ref<'prompts' | 'items' | null>(null);

const isEnabled = computed(() => {
	return !!settingsStore.settings?.mcp_prompts_collection;
});

const showPromptsOption = computed(() => {
	return serverStore.info.mcp_enabled && isEnabled.value && prompts.value.length > 0;
});

const collections = computed(() => {
	return collectionsStore.allCollections.filter((collection) => collection.type !== 'alias');
});

const filteredPrompts = useSearchFilter(prompts, searchQuery, ['name', 'description']);

const filteredCollections = useSearchFilter(collections, searchQuery, [(c) => c.name, (c) => c.collection]);

const showingSearchResults = computed(() => {
	return searchQuery.value && searchQuery.value.length > 0;
});

const menuOptions = computed(() => {
	const options = [];

	if (showPromptsOption.value) {
		options.push({
			id: 'prompts',
			icon: 'magic_button',
			title: t('ai.prompts'),
			subtitle: t('ai.insert_reusable_prompt'),
			action: () => openList('prompts'),
		});
	}

	options.push({
		id: 'items',
		icon: 'box',
		title: t('ai.content'),
		subtitle: t('ai.insert_item_context'),
		action: () => openList('items'),
	});

	if (aiStore.supportsFileUpload) {
		options.push({
			id: 'attach_file',
			icon: 'folder',
			title: t('file_library'),
			subtitle: t('ai.attach_file_subtitle'),
			action: () => {
				showFileDrawer.value = true;
				mainMenuOpen.value = false;
			},
		});

		options.push({
			id: 'upload_file',
			icon: 'upload_file',
			title: t('upload_file'),
			subtitle: t('ai.upload_file_subtitle'),
			action: () => {
				fileInputRef.value?.click();
				mainMenuOpen.value = false;
			},
		});
	}

	if (!searchQuery.value) return options;

	const query = searchQuery.value.toLowerCase();
	return options.filter((opt) => opt.title.toLowerCase().includes(query) || opt.subtitle.toLowerCase().includes(query));
});

async function loadPrompts() {
	if (!isEnabled.value) return;

	loading.value = true;

	try {
		prompts.value = await fetchPrompts();
	} catch {
		notify({
			title: t('ai.failed_to_load_prompts'),
		});
	} finally {
		loading.value = false;
	}
}

function handleCollectionFromItemsList(collection: Collection) {
	// Close menus
	mainMenuOpen.value = false;
	closeList();

	// Open drawer for this collection
	handleCollectionSelect(collection);
}

function handlePromptSelect(prompt: MCPPrompt) {
	const variables = extractVariables(prompt);

	mainMenuOpen.value = false;
	closeList();

	if (variables.length > 0) {
		selectedPrompt.value = prompt;
		selectedPromptVariables.value = variables;
		showVariablesModal.value = true;
	} else {
		stagePrompt(prompt, {});
	}
}

function handleVariablesSubmit(values: Record<string, string>) {
	if (!selectedPrompt.value) return;

	stagePrompt(selectedPrompt.value, values);

	selectedPrompt.value = null;
	selectedPromptVariables.value = [];
	showVariablesModal.value = false;
}

function handleCollectionSelect(collection: Collection) {
	selectedCollection.value = collection.collection;
	mainMenuOpen.value = false;
	showItemDrawer.value = true;
}

async function handleItemSelect(ids: (string | number)[] | null) {
	showItemDrawer.value = false;

	if (selectedCollection.value) {
		await stageItems(selectedCollection.value, ids);
	}

	selectedCollection.value = null;
}

async function handleFileSelect(ids: string[]) {
	showFileDrawer.value = false;
	await stageFiles(ids);
}

function handleFileUpload(event: Event) {
	const files = (event.target as HTMLInputElement).files;
	stageLocalFiles(files);

	if (fileInputRef.value) fileInputRef.value.value = '';
}

onMounted(() => {
	loadPrompts();
});

function focusSearchInput() {
	searchInputRef.value?.$el?.querySelector('input')?.focus();
}

async function handleMenuToggle(isOpen: boolean) {
	mainMenuOpen.value = isOpen;

	if (isOpen) {
		await nextTick();
		focusSearchInput();
	}
}

async function openList(type: 'prompts' | 'items') {
	openListType.value = type;
	searchQuery.value = '';
	await nextTick();
	focusSearchInput();
}

function closeList() {
	openListType.value = null;
	searchQuery.value = '';
}
</script>

<template>
	<div class="ai-context-menu">
		<VMenu
			:model-value="mainMenuOpen"
			placement="top-start"
			show-arrow
			:close-on-content-click="false"
			@update:model-value="handleMenuToggle"
		>
			<template #activator="{ toggle }">
				<VButton v-tooltip="t('ai.add_content')" x-small icon secondary :loading="loading" @click="toggle">
					<VIcon name="add" small />
				</VButton>
			</template>

			<div class="menu-container">
				<div class="menu-header">
					<VInput ref="searchInputRef" v-model="searchQuery" class="search-input" :placeholder="t('search')">
						<template #prepend>
							<VIcon name="search" small />
						</template>
						<template v-if="searchQuery" #append>
							<VIcon name="close" small clickable :aria-label="$t('clear_value')" @click="searchQuery = ''" />
						</template>
					</VInput>
					<div v-if="openListType" class="list-header">
						<VButton x-small icon secondary :aria-label="$t('back')" @click="closeList">
							<VIcon name="arrow_back" small />
						</VButton>
						<span class="list-title">{{ openListType === 'prompts' ? t('ai.prompts') : t('ai.content') }}</span>
					</div>
				</div>

				<div v-if="!openListType" class="menu-options-list">
					<AiContextMenuItem
						v-for="option in menuOptions"
						:key="option.id"
						:icon="option.icon"
						:title="option.title"
						:subtitle="option.subtitle"
						@click="option.action"
					/>

					<template v-if="showingSearchResults">
						<template v-if="showPromptsOption">
							<AiContextMenuItem
								v-for="prompt in filteredPrompts"
								:key="prompt.id"
								icon="chat_bubble"
								:title="formatTitle(prompt.name)"
								:badge="t('ai.prompt')"
								:subtitle="prompt.description"
								@click="handlePromptSelect(prompt)"
							/>
						</template>

						<AiContextMenuItem
							v-for="collection in filteredCollections"
							:key="collection.collection"
							:icon="collection.icon || 'dataset'"
							:title="collection.name || formatTitle(collection.collection)"
							:badge="t('collection')"
							:subtitle="collection.collection"
							@click="handleCollectionSelect(collection)"
						/>

						<div
							v-if="menuOptions.length === 0 && filteredPrompts.length === 0 && filteredCollections.length === 0"
							class="no-results"
						>
							{{ t('no_results') }}
						</div>
					</template>
				</div>

				<AiContextListView
					v-if="openListType === 'prompts'"
					:items="filteredPrompts"
					item-key="id"
					:empty-message="t('no_results')"
				>
					<template #item="{ item: prompt }: { item: MCPPrompt }">
						<AiContextMenuItem
							:title="formatTitle(prompt.name)"
							:subtitle="prompt.description"
							@click="handlePromptSelect(prompt)"
						/>
					</template>
				</AiContextListView>

				<AiContextListView
					v-if="openListType === 'items'"
					:items="filteredCollections"
					item-key="collection"
					:empty-message="t('no_results')"
				>
					<template #item="{ item: collection }: { item: Collection }">
						<AiContextMenuItem
							:icon="collection.icon || 'dataset'"
							:title="collection.name || formatTitle(collection.collection)"
							:subtitle="collection.collection"
							@click="handleCollectionFromItemsList(collection)"
						/>
					</template>
				</AiContextListView>
			</div>
		</VMenu>

		<AiPromptVariablesModal
			v-model="showVariablesModal"
			:prompt="selectedPrompt"
			:variables="selectedPromptVariables"
			@submit="handleVariablesSubmit"
		/>

		<DrawerCollection
			v-if="selectedCollection"
			v-model:active="showItemDrawer"
			:collection="selectedCollection"
			multiple
			@input="handleItemSelect"
		/>

		<DrawerFiles v-model:active="showFileDrawer" multiple @input="handleFileSelect" />

		<input
			ref="fileInputRef"
			type="file"
			multiple
			:accept="AI_ALLOWED_MIME_TYPES.join(',')"
			class="hidden-file-input"
			@change="handleFileUpload"
		/>
	</div>
</template>

<style scoped>
.ai-context-menu {
	display: inline-flex;
}

.hidden-file-input {
	display: none;
}

.menu-container {
	min-inline-size: 18rem;
	max-inline-size: 22.5rem;
	max-block-size: 22.5rem;
	overflow-y: auto;
}

.menu-header {
	position: sticky;
	inset-block-start: 0;
	z-index: 1;
	background-color: var(--theme--popover--menu--background);
}

.search-input {
	padding: 0.4375rem;
}

.list-header {
	display: flex;
	align-items: center;
	gap: 0.4375rem;
	padding: 0.4375rem;
	border-block-end: var(--theme--border-width) solid var(--theme--border-color-subdued);
}

.list-title {
	font-weight: 600;
	font-size: 0.8125rem;
	color: var(--theme--foreground);
}

.menu-options-list {
	padding-block-end: 0.25rem;
}

.no-results {
	text-align: center;
	color: var(--theme--foreground-subdued);
	padding: 0.6875rem;
}
</style>
