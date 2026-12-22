<script setup lang="ts">
import type { Field } from '@directus/types';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { resolveTranslationTargetPermission, type TranslationTargetPermissionReason } from './ai-translation';
import type { TranslationJob } from './use-translation-job';
import type { AppModelDefinition } from '@/ai/models';
import { useAiStore } from '@/ai/stores/use-ai';
import { getModelKey, resolveModelByKey } from '@/ai/utils/available-models';
import api from '@/api';
import VButton from '@/components/v-button.vue';
import VCheckbox from '@/components/v-checkbox.vue';
import VDivider from '@/components/v-divider.vue';
import VDrawer from '@/components/v-drawer.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VInput from '@/components/v-input.vue';
import VListItemContent from '@/components/v-list-item-content.vue';
import VListItemIcon from '@/components/v-list-item-icon.vue';
import VListItem from '@/components/v-list-item.vue';
import VList from '@/components/v-list.vue';
import VMenu from '@/components/v-menu.vue';
import VNotice from '@/components/v-notice.vue';
import VProgressLinear from '@/components/v-progress-linear.vue';
import VSelect from '@/components/v-select/v-select.vue';
import VTextOverflow from '@/components/v-text-overflow.vue';
import type { RelationM2M } from '@/composables/use-relation-m2m';
import type { DisplayItem } from '@/composables/use-relation-multiple';
import { usePermissionsStore } from '@/stores/permissions';
import { useSettingsStore } from '@/stores/settings';
import { useUserStore } from '@/stores/user';
import { notify } from '@/utils/notify';
import { unexpectedError } from '@/utils/unexpected-error';

const nonTranslatableInterfaces = new Set([
	'select-dropdown',
	'select-multiple-dropdown',
	'select-radio',
	'select-multiple-checkbox',
	'boolean',
	'datetime',
	'slider',
	'file',
	'file-image',
	'files',
	'collection-item-dropdown',
	'collection-item-multiple-dropdown',
	'map',
	'select-color',
]);

const props = defineProps<{
	modelValue: boolean;
	languageOptions: Record<string, any>[];
	displayItems: DisplayItem[];
	fields: Field[];
	relationInfo?: RelationM2M;
	getItemWithLang: (items: Record<string, any>[], lang: string | undefined) => DisplayItem | undefined;
	defaultSourceLanguage?: string;
	translationJob: TranslationJob;
}>();

const emit = defineEmits<{
	(e: 'update:modelValue', value: boolean): void;
}>();

const { t } = useI18n();
const aiStore = useAiStore();
const permissionsStore = usePermissionsStore();
const settingsStore = useSettingsStore();
const userStore = useUserStore();

type ModalState = 'config' | 'status';

const modalState = computed<ModalState>(() => {
	if (props.translationJob.jobState.value === 'translating') return 'status';
	if (props.translationJob.jobState.value === 'complete' && props.translationJob.hasErrors.value) return 'status';
	return 'config';
});

const sourceLanguage = ref<string>(props.defaultSourceLanguage ?? props.languageOptions[0]?.value ?? '');
const selectedFields = ref<string[]>([]);
const selectedTargetLanguages = ref<string[]>([]);

const {
	selectedModel,
	onModelSelect,
	modelSelectorActive,
	modelSearch,
	shouldShowModelSelector,
	shouldShowModelSearch,
	visibleModels,
	resetModelSelection,
} = useModelSelection();

const translatableFields = computed(() => {
	if (!props.relationInfo) return [];

	const junctionField = props.relationInfo.junctionField.field;
	const reverseJunctionField = props.relationInfo.reverseJunctionField.field;
	const pkField = props.relationInfo.junctionPrimaryKeyField.field;

	return props.fields.filter((field) => {
		if (field.field === junctionField) return false;
		if (field.field === reverseJunctionField) return false;
		if (field.field === pkField) return false;
		if (field.type !== 'string' && field.type !== 'text') return false;
		if (field.meta?.hidden !== false) return false;
		if (field.meta?.readonly !== false) return false;
		if (field.meta?.interface && nonTranslatableInterfaces.has(field.meta.interface)) return false;
		return true;
	});
});

function getFieldLabel(field: Field): string {
	return field.name ?? field.field;
}

function getSourceFieldValue(fieldName: string): string | null {
	const item = props.getItemWithLang(props.displayItems, sourceLanguage.value);
	if (!item) return null;

	const val = item[fieldName];
	if (val === null || val === undefined || val === '') return null;

	return String(val);
}

function getTruncatedSourceValue(fieldName: string, maxLength = 60): string {
	const val = getSourceFieldValue(fieldName);
	if (!val) return '';

	if (val.length <= maxLength) return val;
	return val.slice(0, maxLength) + '…';
}

const targetLanguageOptions = computed(() =>
	props.languageOptions
		.filter((lang) => lang.value !== sourceLanguage.value)
		.sort((a, b) => {
			const aComplete = isLanguageComplete(a.value);
			const bComplete = isLanguageComplete(b.value);

			if (aComplete !== bComplete) return aComplete ? 1 : -1;
			return (a.text as string).localeCompare(b.text as string);
		}),
);

function isLanguageComplete(langCode: string): boolean {
	const progress = languageFieldProgress.value[langCode];
	if (!progress) return false;
	return progress.current === progress.max && progress.max > 0;
}

const languageFieldProgress = computed(() => {
	const result: Record<string, { current: number; max: number }> = {};
	const max = selectedFields.value.length;

	for (const lang of props.languageOptions.filter((l) => l.value !== sourceLanguage.value)) {
		const item = props.getItemWithLang(props.displayItems, lang.value);

		if (!item) {
			result[lang.value] = { current: 0, max };
			continue;
		}

		const current = selectedFields.value.filter((fieldName) => {
			const val = item[fieldName];
			return val !== null && val !== undefined && val !== '';
		}).length;

		result[lang.value] = { current, max };
	}

	return result;
});

const {
	targetPermissions,
	permissionsLoaded,
	permissionsLoading,
	permittedTargetLanguages,
	loadTargetPermissions,
	ensureTargetPermissionsLoaded,
	getTargetPermissionReason,
} = useTargetPermissions();

const translatableFieldsByName = computed(() => new Map(translatableFields.value.map((field) => [field.field, field])));

const languageOptionsByCode = computed(() => new Map(props.languageOptions.map((lang) => [lang.value, lang])));

const emptySourceFields = computed(() => {
	const empty = new Set<string>();

	for (const field of translatableFields.value) {
		if (!getSourceFieldValue(field.field)) {
			empty.add(field.field);
		}
	}

	return empty;
});

function preselectFieldsFromSource() {
	const sourceItem = props.getItemWithLang(props.displayItems, sourceLanguage.value);

	selectedFields.value = translatableFields.value
		.filter((f) => {
			const val = sourceItem?.[f.field];
			return val !== null && val !== undefined && val !== '';
		})
		.map((f) => f.field);
}

watch(
	() => props.modelValue,
	(open) => {
		if (open) {
			if (modalState.value === 'status') {
				return;
			}

			// Fresh config
			resetToConfig();
		} else {
			targetPermissions.value = {};
			permissionsLoaded.value = false;
		}
	},
);

watch(
	() => props.translationJob.jobState.value,
	(state) => {
		if (state !== 'complete') return;

		if (props.translationJob.hasErrors.value) {
			notify({
				title: t('interfaces.translations.translation_has_errors'),
				type: 'error',
			});

			return;
		}

		const hasWarnings = Object.values(props.translationJob.langStatuses.value).some((s) => s.warning);

		notify({
			title: t(
				hasWarnings
					? 'interfaces.translations.translation_complete_with_warnings'
					: 'interfaces.translations.translation_complete',
			),
			type: hasWarnings ? 'warning' : 'success',
		});

		props.translationJob.reset();
		resetToConfig();
	},
);

function resetToConfig() {
	permissionsLoaded.value = false;
	targetPermissions.value = {};
	sourceLanguage.value = props.defaultSourceLanguage ?? props.languageOptions[0]?.value ?? '';
	resetModelSelection();
	preselectFieldsFromSource();

	selectedTargetLanguages.value = targetLanguageOptions.value
		.filter((lang) => !isLanguageComplete(lang.value))
		.map((lang) => lang.value);

	void loadTargetPermissions();
}

watch(sourceLanguage, (newSource, oldSource) => {
	if (newSource === oldSource) return;

	// Re-run field preselection based on new source
	preselectFieldsFromSource();

	selectedTargetLanguages.value = selectedTargetLanguages.value.filter((lang) => lang !== newSource);

	if (props.modelValue) {
		void loadTargetPermissions();
	}
});

function selectAllFields() {
	selectedFields.value = translatableFields.value
		.filter((f) => !emptySourceFields.value.has(f.field))
		.map((f) => f.field);
}

function deselectAllFields() {
	selectedFields.value = [];
}

function selectAllTargets() {
	selectedTargetLanguages.value = targetLanguageOptions.value
		.filter((lang) => targetPermissions.value[lang.value]?.allowed === true)
		.map((lang) => lang.value);
}

function deselectAllTargets() {
	selectedTargetLanguages.value = [];
}

function toggleFieldSelection(fieldName: string, enabled: boolean) {
	if (emptySourceFields.value.has(fieldName)) return;

	if (enabled) {
		if (!selectedFields.value.includes(fieldName)) selectedFields.value.push(fieldName);
		return;
	}

	selectedFields.value = selectedFields.value.filter((field) => field !== fieldName);
}

function toggleTargetSelection(langCode: string, enabled: boolean) {
	if (targetPermissions.value[langCode]?.allowed !== true) {
		return;
	}

	if (enabled) {
		if (!selectedTargetLanguages.value.includes(langCode)) selectedTargetLanguages.value.push(langCode);
		return;
	}

	selectedTargetLanguages.value = selectedTargetLanguages.value.filter((lang) => lang !== langCode);
}

const sourceContent = computed(() => {
	const item = props.getItemWithLang(props.displayItems, sourceLanguage.value);
	const content: Record<string, string> = {};

	if (!item) return content;

	for (const fieldName of selectedFields.value) {
		const val = item[fieldName];

		if (val !== null && val !== undefined && val !== '') {
			content[fieldName] = String(val);
		}
	}

	return content;
});

const hasSourceContent = computed(() => Object.keys(sourceContent.value).length > 0);

const selectedTargetCount = computed(() => selectedTargetLanguages.value.length);

const selectableFieldCount = computed(() => translatableFields.value.length - emptySourceFields.value.size);

const allFieldsSelected = computed(
	() => selectedFields.value.length === selectableFieldCount.value && selectableFieldCount.value > 0,
);

const allTargetsSelected = computed(() => {
	const permitted = targetLanguageOptions.value.filter((lang) => targetPermissions.value[lang.value]?.allowed === true);

	return selectedTargetLanguages.value.length === permitted.length && permitted.length > 0;
});

const canTranslate = computed(
	() =>
		hasSourceContent.value &&
		permittedTargetLanguages.value.length > 0 &&
		selectedFields.value.length > 0 &&
		selectedModel.value !== null &&
		permissionsLoaded.value &&
		!permissionsLoading.value,
);

async function translate() {
	if (!selectedModel.value) return;

	await ensureTargetPermissionsLoaded();

	if (!canTranslate.value) return;

	const job = props.translationJob;
	const allowedTargets = permittedTargetLanguages.value;

	const fieldsWithContent = Object.keys(sourceContent.value);

	const fieldDefinitions = fieldsWithContent
		.map((fieldName) => translatableFieldsByName.value.get(fieldName))
		.filter((field): field is Field => field !== undefined);

	job.start({
		sourceLanguage: sourceLanguage.value,
		targetLanguages: allowedTargets,
		model: selectedModel.value,
		sourceContent: { ...sourceContent.value },
		fieldDefinitions,
	});

	close();
}

async function retryLanguage(langCode: string) {
	await ensureTargetPermissionsLoaded();

	if (targetPermissions.value[langCode]?.allowed !== true) {
		const { langStatuses } = props.translationJob;

		langStatuses.value[langCode] = {
			status: 'error',
			error: getTargetPermissionReason(langCode) ?? t('not_allowed'),
		};

		return;
	}

	await props.translationJob.retry(langCode);
}

function close() {
	emit('update:modelValue', false);
}

function cancelJob() {
	props.translationJob.cancel();
	emit('update:modelValue', false);
}

const job = props.translationJob;

const errorLanguages = computed(() =>
	Object.entries(job.langStatuses.value)
		.filter(([, entry]) => entry.status === 'error')
		.map(([langCode]) => langCode),
);

const statusFields = computed(() =>
	translatableFields.value.filter((field) => selectedFields.value.includes(field.field)),
);

const statusTargetLanguages = computed(() =>
	targetLanguageOptions.value.filter((lang) => selectedTargetLanguages.value.includes(lang.value)),
);

function getFieldStatus(fieldName: string): 'active' | 'queued' | 'done' | 'idle' {
	const langCodes = statusTargetLanguages.value.map((lang) => lang.value);

	if (langCodes.some((langCode) => job.getActiveField(langCode) === fieldName)) return 'active';

	if (
		langCodes.length > 0 &&
		langCodes.every((langCode) => {
			const completedFields = job.getCompletedFields(langCode);
			return completedFields.includes(fieldName) || job.langStatuses.value[langCode]?.status === 'done';
		})
	) {
		return 'done';
	}

	if (langCodes.some((langCode) => job.getQueuedFields(langCode).includes(fieldName))) return 'queued';

	return 'idle';
}

function getLanguageProgressCount(langCode: string) {
	return job.getCompletedFields(langCode).length;
}

function getLanguageProgressValue(langCode: string) {
	const max = statusFields.value.length;
	if (max === 0) return 0;

	const status = job.langStatuses.value[langCode]?.status;

	if (status === 'done') return 100;

	return Math.round((getLanguageProgressCount(langCode) / max) * 100);
}

function isIndeterminateLanguage(langCode: string) {
	const status = job.langStatuses.value[langCode]?.status;
	if (!isActiveStatus(status)) return false;
	return getLanguageProgressCount(langCode) === 0;
}

function isActiveStatus(status: string | undefined) {
	return status === 'translating' || status === 'retrying';
}

function useModelSelection() {
	const selectedModelId = ref<string | null>(null);

	const configuredDefaultModelId = computed(() => settingsStore.settings?.ai_translation_default_model ?? null);

	const selectedModel = computed<AppModelDefinition | null>(() => {
		return (
			resolveModelByKey(selectedModelId.value, aiStore.models) ??
			resolveModelByKey(configuredDefaultModelId.value, aiStore.models) ??
			aiStore.models[0] ??
			null
		);
	});

	function onModelSelect(model: AppModelDefinition) {
		selectedModelId.value = getModelKey(model);
	}

	function resetModelSelection() {
		selectedModelId.value = configuredDefaultModelId.value;
	}

	const modelSelectorActive = ref(false);
	const modelSearch = ref('');

	const shouldShowModelSelector = computed(() => aiStore.models.length > 1);
	const shouldShowModelSearch = computed(() => aiStore.models.length > 10 || modelSearch.value.length > 0);

	const visibleModels = computed(() => {
		const searchTerm = modelSearch.value.trim().toLowerCase();

		if (!searchTerm) return aiStore.models;

		return aiStore.models.filter((model) =>
			[model.name, model.model, model.provider].some((value) => value.toLowerCase().includes(searchTerm)),
		);
	});

	watch(modelSelectorActive, (active) => {
		if (!active) {
			modelSearch.value = '';
		}
	});

	return {
		selectedModel,
		onModelSelect,
		modelSelectorActive,
		modelSearch,
		shouldShowModelSelector,
		shouldShowModelSearch,
		visibleModels,
		resetModelSelection,
	};
}

function useTargetPermissions() {
	const targetPermissions = ref<
		Record<string, { allowed: boolean; loading: boolean; reason?: TranslationTargetPermissionReason }>
	>({});

	const permissionsLoaded = ref(false);
	let permissionRequestId = 0;

	const permissionsLoading = computed(() =>
		targetLanguageOptions.value.some((lang) => targetPermissions.value[lang.value]?.loading === true),
	);

	const permittedTargetLanguages = computed(() =>
		selectedTargetLanguages.value.filter((langCode) => targetPermissions.value[langCode]?.allowed === true),
	);

	function getTargetPermissionReason(langCode: string): string | null {
		const reason = targetPermissions.value[langCode]?.reason;

		if (reason === 'pending-delete') return t('interfaces.translations.translation_pending_delete');
		if (reason === 'not-allowed') return t('interfaces.translations.translation_not_allowed');
		if (reason === 'error') return t('interfaces.translations.permission_check_failed');
		return null;
	}

	async function loadTargetPermissions() {
		if (!props.relationInfo) {
			targetPermissions.value = {};
			permissionsLoaded.value = true;
			return;
		}

		const requestId = ++permissionRequestId;
		const info = props.relationInfo;
		const collection = info.junctionCollection.collection;
		const updatePermissionAccess = permissionsStore.getPermission(collection, 'update')?.access ?? null;
		const hasCreatePermission = permissionsStore.hasPermission(collection, 'create');

		targetPermissions.value = Object.fromEntries(
			targetLanguageOptions.value.map((lang) => [lang.value, { allowed: false, loading: true }]),
		);

		permissionsLoaded.value = false;

		const permissionEntries = await Promise.all(
			targetLanguageOptions.value.map(async (lang) => {
				const existing = props.getItemWithLang(props.displayItems, lang.value);
				const itemPrimaryKey = existing?.[info.junctionPrimaryKeyField.field];

				try {
					const permission = await resolveTranslationTargetPermission({
						isAdmin: userStore.isAdmin,
						isMarkedForDeletion: existing?.$type === 'deleted',
						itemPrimaryKey,
						hasCreatePermission,
						updatePermissionAccess,
						fetchItemUpdatePermission: async () => {
							if (itemPrimaryKey === undefined || itemPrimaryKey === null) return false;

							const response = await api.get<{ data: { update: { access: boolean } } }>(
								`/permissions/me/${collection}/${encodeURIComponent(itemPrimaryKey)}`,
							);

							return response.data.data.update.access;
						},
					});

					return [lang.value, { ...permission, loading: false }] as const;
				} catch (error) {
					unexpectedError(error);
					return [lang.value, { allowed: false, reason: 'error' as const, loading: false }] as const;
				}
			}),
		);

		if (requestId !== permissionRequestId) return;

		targetPermissions.value = Object.fromEntries(permissionEntries);
		permissionsLoaded.value = true;

		selectedTargetLanguages.value = selectedTargetLanguages.value.filter(
			(lang) => lang !== sourceLanguage.value && targetPermissions.value[lang]?.allowed === true,
		);
	}

	async function ensureTargetPermissionsLoaded() {
		if (!permissionsLoaded.value || permissionsLoading.value) {
			await loadTargetPermissions();
		}
	}

	return {
		targetPermissions,
		permissionsLoaded,
		permissionsLoading,
		permittedTargetLanguages,
		loadTargetPermissions,
		ensureTargetPermissionsLoaded,
		getTargetPermissionReason,
	};
}
</script>

<template>
	<VDrawer
		:model-value="modelValue"
		icon="auto_awesome"
		:title="$t('interfaces.translations.ai_translate')"
		@update:model-value="$emit('update:modelValue', $event)"
		@cancel="close"
	>
		<template #title>
			<span class="drawer-title">{{ $t('interfaces.translations.ai_translate') }}</span>
		</template>

		<div class="content">
			<!-- State 1: Configuration -->
			<template v-if="modalState === 'config'">
				<VNotice v-if="aiStore.models.length === 0" type="warning">
					{{ $t('interfaces.translations.no_translation_models') }}
				</VNotice>

				<VNotice v-if="languageOptions.length <= 1" type="info">
					{{ $t('interfaces.translations.no_additional_languages') }}
				</VNotice>

				<template v-else>
					<div class="section">
						<div class="field-grid" :class="{ 'has-two-columns': shouldShowModelSelector }">
							<div class="field-group">
								<div class="section-header">
									<span class="section-title-label">{{ $t('interfaces.translations.source_language') }}</span>
								</div>

								<VSelect v-model="sourceLanguage" :items="languageOptions" item-text="text" item-value="value" />
							</div>

							<div v-if="shouldShowModelSelector" class="field-group">
								<div class="section-header">
									<span class="section-title-label">{{ $t('interfaces.translations.model') }}</span>
								</div>

								<VMenu v-model="modelSelectorActive" placement="bottom-start">
									<template #activator="{ toggle, active }">
										<VInput
											class="model-field-input"
											:model-value="selectedModel?.name ?? ''"
											full-width
											readonly
											clickable
											:active="active"
											@click="toggle"
											@keydown:enter="toggle"
											@keydown:space="toggle"
										>
											<template #prepend>
												<component :is="selectedModel?.icon" v-if="selectedModel?.icon" class="model-icon" />
											</template>

											<template #append>
												<VIcon name="expand_more" :class="{ active }" />
											</template>
										</VInput>
									</template>

									<VList class="model-list">
										<VListItem v-if="shouldShowModelSearch">
											<VListItemContent>
												<VInput v-model="modelSearch" autofocus small :placeholder="$t('search')" @click.stop.prevent>
													<template #append>
														<VIcon small name="search" />
													</template>
												</VInput>
											</VListItemContent>
										</VListItem>

										<VListItem v-if="visibleModels.length === 0">
											<VListItemContent>
												{{ $t('no_options_available') }}
											</VListItemContent>
										</VListItem>

										<template
											v-for="(modelDefinition, index) in visibleModels"
											:key="`${modelDefinition.provider}:${modelDefinition.model}`"
										>
											<VDivider v-if="index !== 0 && modelDefinition.provider !== visibleModels[index - 1]?.provider" />

											<VListItem
												:active="
													selectedModel?.provider === modelDefinition.provider &&
													selectedModel?.model === modelDefinition.model
												"
												clickable
												@click="onModelSelect(modelDefinition)"
											>
												<VListItemIcon>
													<component :is="modelDefinition.icon" v-if="modelDefinition.icon" class="model-icon" />
												</VListItemIcon>
												<VListItemContent>
													<div class="model-list-item-content">
														<VTextOverflow :text="modelDefinition.name" />
													</div>
												</VListItemContent>
											</VListItem>
										</template>
									</VList>
								</VMenu>
							</div>
						</div>
					</div>

					<!-- Fields to Translate -->
					<div class="section">
						<div class="section-header">
							<span class="section-title-label">{{ $t('fields_to_translate') }}</span>
						</div>

						<div class="selection-panel">
							<div class="selection-content">
								<div
									v-for="field in translatableFields"
									:key="field.field"
									v-tooltip="
										emptySourceFields.has(field.field) ? t('interfaces.translations.field_empty_tooltip') : undefined
									"
									class="field-row"
									:class="{ disabled: emptySourceFields.has(field.field) }"
									@click="toggleFieldSelection(field.field, !selectedFields.includes(field.field))"
								>
									<VCheckbox
										:model-value="selectedFields.includes(field.field)"
										:disabled="emptySourceFields.has(field.field)"
										:aria-label="getFieldLabel(field)"
										@update:model-value="toggleFieldSelection(field.field, $event)"
										@click.stop
									/>

									<div class="field-info">
										<span class="field-label">{{ getFieldLabel(field) }}</span>
										<span v-if="getSourceFieldValue(field.field)" class="field-preview">
											{{ getTruncatedSourceValue(field.field) }}
										</span>
										<span v-else class="field-preview empty">{{ $t('interfaces.translations.empty') }}</span>
									</div>
								</div>
							</div>

							<div class="selection-footer">
								<button type="button" :disabled="allFieldsSelected" @click="selectAllFields">
									{{ $t('select_all') }}
								</button>
								/
								<button type="button" :disabled="selectedFields.length === 0" @click="deselectAllFields">
									{{ $t('deselect_all') }}
								</button>
							</div>
						</div>
					</div>

					<!-- Target Languages -->
					<div class="section">
						<div class="section-header">
							<span class="section-title-label">
								{{ $t('interfaces.translations.target_languages') }}
								({{ selectedTargetCount }}/{{ targetLanguageOptions.length }})
							</span>
						</div>

						<div class="selection-panel">
							<div class="selection-content">
								<div
									v-for="lang in targetLanguageOptions"
									:key="lang.value"
									class="language-row"
									@click="toggleTargetSelection(lang.value, !selectedTargetLanguages.includes(lang.value))"
								>
									<VCheckbox
										:model-value="selectedTargetLanguages.includes(lang.value)"
										:disabled="
											targetPermissions[lang.value]?.loading || targetPermissions[lang.value]?.allowed === false
										"
										:aria-label="lang.text"
										@update:model-value="toggleTargetSelection(lang.value, $event)"
										@click.stop
									/>

									<span class="language-label">{{ lang.text }}</span>

									<div class="language-progress">
										<span class="progress-text">
											{{ languageFieldProgress[lang.value]?.current ?? 0 }}/{{
												languageFieldProgress[lang.value]?.max ?? 0
											}}
										</span>

										<VProgressLinear
											:value="
												(languageFieldProgress[lang.value]?.max ?? 0) > 0
													? ((languageFieldProgress[lang.value]?.current ?? 0) /
															(languageFieldProgress[lang.value]?.max ?? 1)) *
														100
													: 0
											"
											rounded
											colorful
										/>
									</div>

									<div v-if="targetPermissions[lang.value]?.allowed === false" class="permission-note">
										{{ getTargetPermissionReason(lang.value) }}
									</div>
								</div>
							</div>

							<div class="selection-footer">
								<button type="button" :disabled="allTargetsSelected" @click="selectAllTargets">
									{{ $t('select_all') }}
								</button>
								/
								<button type="button" :disabled="selectedTargetLanguages.length === 0" @click="deselectAllTargets">
									{{ $t('deselect_all') }}
								</button>
							</div>
						</div>
					</div>

					<!-- Empty source warning -->
					<VNotice v-if="!hasSourceContent && selectedFields.length > 0" type="warning">
						{{ $t('interfaces.translations.no_source_content') }}
					</VNotice>

					<VButton class="translate-button" :disabled="!canTranslate" full-width @click="translate">
						{{ $t('interfaces.translations.translate_n_languages', selectedTargetCount) }}
					</VButton>
				</template>
			</template>

			<!-- State 2: Active or failed translation job -->
			<template v-if="modalState === 'status'">
				<p v-if="job.jobState.value !== 'complete'" class="translating-title">
					{{
						t('interfaces.translations.ai_translating_progress', {
							done: job.completedCount.value,
							total: job.totalCount.value,
						})
					}}
				</p>

				<VNotice v-for="langCode in errorLanguages" :key="'err-' + langCode" type="danger" class="error-notice">
					<div class="error-notice-content">
						<span>
							{{ languageOptionsByCode.get(langCode)?.text }}:
							{{ job.langStatuses.value[langCode]?.error }}
						</span>
						<VButton x-small secondary @click="retryLanguage(langCode)">{{ $t('retry') }}</VButton>
					</div>
				</VNotice>

				<div class="section">
					<div class="section-header">
						<span class="section-title-label">{{ $t('fields_to_translate') }}</span>
					</div>

					<div class="selection-panel">
						<div class="selection-content status-content">
							<div
								v-for="field in statusFields"
								:key="field.field"
								class="field-row status-field-row"
								:class="`translation-status-${getFieldStatus(field.field)}`"
							>
								<span
									class="status-dot"
									:class="{ active: getFieldStatus(field.field) === 'active' }"
									aria-hidden="true"
								/>

								<div class="field-info">
									<span class="field-label">{{ getFieldLabel(field) }}</span>
									<span v-if="getSourceFieldValue(field.field)" class="field-preview">
										{{ getTruncatedSourceValue(field.field) }}
									</span>
									<span v-else class="field-preview empty">{{ $t('interfaces.translations.empty') }}</span>
								</div>

								<VIcon v-if="getFieldStatus(field.field) === 'done'" name="check" class="status-icon done" x-small />
							</div>
						</div>
					</div>
				</div>

				<div class="section">
					<div class="section-header">
						<span class="section-title-label">
							{{ $t('interfaces.translations.target_languages') }}
							({{ statusTargetLanguages.length }})
						</span>
					</div>

					<div class="selection-panel">
						<div class="selection-content status-content">
							<div
								v-for="lang in statusTargetLanguages"
								:key="lang.value"
								class="language-row status-language-row"
								:class="`status-${job.langStatuses.value[lang.value]?.status ?? 'pending'}`"
							>
								<span class="language-label">{{ lang.text }}</span>

								<div class="language-progress">
									<span class="progress-text">
										{{ getLanguageProgressCount(lang.value) }}/{{ statusFields.length }}
									</span>

									<VProgressLinear
										:value="getLanguageProgressValue(lang.value)"
										:indeterminate="isIndeterminateLanguage(lang.value)"
										rounded
									/>
								</div>
							</div>
						</div>
					</div>
				</div>

				<VButton class="translate-button" secondary full-width @click="cancelJob">
					{{ $t('cancel') }}
				</VButton>
			</template>
		</div>
	</VDrawer>
</template>

<style scoped>
.drawer-title {
	font-weight: 600;
}

.content {
	display: flex;
	flex-direction: column;
	gap: var(--theme--form--row-gap);
	padding: var(--content-padding);
	padding-block-end: var(--content-padding-bottom);
}

.section-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	margin-block-end: 0.5rem;
}

.section-title-label {
	font-weight: 600;
	font-size: 0.875rem;
}

.field-grid {
	display: grid;
	gap: 1rem;

	&.has-two-columns {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
}

.field-group {
	min-inline-size: 0;
}

.model-list {
	inline-size: min(22rem, calc(100vw - 4rem));
}

.model-field-input :deep(.prepend) {
	display: flex;
	align-items: center;
}

.model-icon {
	display: block;
	inline-size: 0.875rem;
	block-size: 0.875rem;
	flex-shrink: 0;
}

.model-list-item-content {
	display: flex;
	align-items: center;
}

.selection-panel {
	border: var(--theme--border-width) solid var(--theme--border-color);
	border-radius: var(--theme--border-radius);
	overflow: hidden;
}

.selection-content {
	display: flex;
	flex-direction: column;
	max-block-size: 15.75rem;
	overflow-y: auto;
	padding: 0.5rem;
}

.status-content {
	max-block-size: none;
}

.selection-footer {
	position: sticky;
	inset-inline-end: 0;
	inset-block-end: 0;
	float: inline-end;
	inline-size: max-content;
	padding: 0.25rem 0.4375rem;
	text-align: end;
	color: var(--theme--foreground-subdued);
	background-color: var(--theme--background);
	border-start-start-radius: var(--theme--border-radius);

	& button {
		color: var(--theme--foreground-subdued);
		cursor: pointer;
		transition: color var(--fast) var(--transition);
	}

	& button:hover:not(:disabled) {
		color: var(--theme--foreground);
	}

	& button:disabled {
		color: var(--theme--foreground-subdued);
		cursor: not-allowed;
		opacity: 0.5;
	}
}

.field-row {
	display: flex;
	align-items: center;
	gap: 0.5rem;
	padding: 0.375rem 0.5rem;
	border-radius: var(--theme--border-radius);
	cursor: pointer;

	&:hover:not(.disabled) {
		background-color: var(--theme--background-normal);
	}

	&.disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
}

.status-field-row {
	cursor: default;
	padding-inline-start: 0.75rem;

	&:hover {
		background-color: transparent;
	}

	&.translation-status-queued {
		background-color: transparent;
		box-shadow: none;
	}

	&.translation-status-active {
		background-color: color-mix(in srgb, var(--theme--primary) 4%, transparent);
	}

	&.translation-status-done {
		background-color: transparent;
		box-shadow: none;
	}
}

.status-dot {
	inline-size: 0.4375rem;
	block-size: 0.4375rem;
	border-radius: 50%;
	flex-shrink: 0;
	background-color: transparent;
	border: var(--theme--border-width) solid color-mix(in srgb, var(--theme--foreground-subdued) 55%, transparent);
	transition:
		background-color var(--fast) var(--transition),
		border-color var(--fast) var(--transition);

	&.active {
		background-color: var(--theme--primary);
		border-color: var(--theme--primary);
		box-shadow: 0 0 0 0.1875rem color-mix(in srgb, var(--theme--primary) 14%, transparent);
	}
}

.field-info {
	display: flex;
	align-items: center;
	gap: 0.75rem;
	flex: 1;
	min-inline-size: 0;
}

.field-label {
	font-size: 0.875rem;
	white-space: nowrap;
}

.field-preview {
	font-size: 0.75rem;
	color: var(--theme--foreground-subdued);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
	min-inline-size: 0;

	&.empty {
		font-style: italic;
	}
}

.language-row {
	display: flex;
	align-items: center;
	gap: 0.5rem;
	padding: 0.375rem 0.5rem;
	border-radius: var(--theme--border-radius);
	flex-wrap: wrap;
	row-gap: 0.25rem;
	cursor: pointer;

	&:hover {
		background-color: var(--theme--background-normal);
	}
}

.status-language-row {
	cursor: default;

	&:hover {
		background-color: transparent;
	}

	&.status-translating,
	&.status-retrying {
		--v-progress-linear-color: var(--theme--primary);
		--v-progress-linear-background-color: var(--theme--primary-background);
	}

	&.status-done {
		--v-progress-linear-color: var(--theme--success);
		--v-progress-linear-background-color: var(--theme--success-background);
	}

	&.status-error {
		--v-progress-linear-color: var(--theme--danger);
		--v-progress-linear-background-color: var(--theme--danger-background);
	}

	&.status-pending {
		--v-progress-linear-color: var(--theme--foreground-subdued);
		--v-progress-linear-background-color: var(--theme--background-normal);
	}
}

.language-label {
	font-size: 0.875rem;
	flex: 1;
}

.language-progress {
	display: flex;
	align-items: center;
	gap: 0.5rem;
	min-inline-size: 7.5rem;
}

.progress-text {
	font-size: 0.75rem;
	color: var(--theme--foreground-subdued);
	white-space: nowrap;
}

.v-progress-linear {
	max-inline-size: 5rem;
}

.permission-note {
	flex-basis: 100%;
	font-size: 0.75rem;
	color: var(--theme--danger);
	padding-inline-start: 1.75rem;
}

.translating-title {
	font-weight: 600;
}

.error-notice-content {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.5rem;
	inline-size: 100%;
}

@media (width <= 40rem) {
	.field-grid.has-two-columns {
		grid-template-columns: minmax(0, 1fr);
	}
}
</style>
