<script setup lang="ts">
import { useCollection } from '@directus/composables';
import { DIRECTUS_SECURITY_BEST_PRACTICES_URL } from '@directus/constants';
import { Filter } from '@directus/types';
import { getEndpoint } from '@directus/utils';
import type { AxiosProgressEvent } from 'axios';
import { debounce, pick } from 'lodash-es';
import { computed, reactive, ref, toRefs, watch } from 'vue';
import { I18nT, useI18n } from 'vue-i18n';
import PrivateViewHeaderBarActionButton from '../private-view/components/private-view-header-bar-action-button.vue';
import ImportErrorDialog from './import-error-dialog.vue';
import SidebarDetail from './sidebar-detail.vue';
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
import VNotice from '@/components/v-notice.vue';
import VProgressLinear from '@/components/v-progress-linear.vue';
import VRemove from '@/components/v-remove.vue';
import VSelect from '@/components/v-select/v-select.vue';
import { useCollectionPermissions } from '@/composables/use-permissions';
import InterfaceSystemField from '@/interfaces/_system/system-field/system-field.vue';
import InterfaceSystemFields from '@/interfaces/_system/system-fields/system-fields.vue';
import InterfaceSystemFilter from '@/interfaces/_system/system-filter/system-filter.vue';
import { useFieldsStore } from '@/stores/fields';
import { useServerStore } from '@/stores/server';
import { useSettingsStore } from '@/stores/settings';
import type { APIError } from '@/types/error';
import { getPublicURL } from '@/utils/get-root-path';
import { notify } from '@/utils/notify';
import { readableMimeType } from '@/utils/readable-mime-type';
import { unexpectedError } from '@/utils/unexpected-error';
import FolderPicker from '@/views/private/components/folder-picker.vue';

type LayoutQuery = {
	fields?: string[];
	sort?: string;
	limit?: number;
};

const props = defineProps<{
	collection: string;
	layoutQuery?: LayoutQuery;
	filter?: Filter;
	search?: string;
	onDownload?: () => Promise<void>;
}>();

const emit = defineEmits(['refresh']);

const { t, n } = useI18n();

const { collection } = toRefs(props);

const fileInput = ref<HTMLInputElement | null>(null);

const file = ref<File | null>(null);
const { uploading, progress, importing, uploadFile, background: backgroundImport } = useUpload();

const exportDialogActive = ref(false);

const errorDialogActive = ref(false);
const errorDialogRows = ref<APIError[]>([]);

const fileExtension = computed(() => {
	if (file.value === null) return null;
	return readableMimeType(file.value.type, true);
});

const { primaryKeyField, fields, info: collectionInfo } = useCollection(collection);

const { createAllowed } = useCollectionPermissions(collection);
const { readAllowed: readFoldersAllowed } = useCollectionPermissions('directus_folders');
const { createAllowed: createFilesAllowed } = useCollectionPermissions('directus_files');

const { info } = useServerStore();
const settingsStore = useSettingsStore();
const fieldsStore = useFieldsStore();

const queryLimitMax = info.queryLimit === undefined || info.queryLimit.max === -1 ? Infinity : info.queryLimit.max;
const defaultLimit = info.queryLimit !== undefined ? Math.min(25, queryLimitMax) : 25;

const isVirtualField = (fieldName: string) => fieldName.startsWith('$');

const isExportableField = (field: { field: string }) => isVirtualField(field.field) === false;

const sanitizeExportFields = (fieldNames: string[] | undefined) => {
	return (
		fieldNames?.filter(
			(fieldName) => isVirtualField(fieldName) === false && fieldsStore.getField(collection.value, fieldName) !== null,
		) ?? []
	);
};

const getDefaultExportFields = () => {
	return (
		fields.value
			?.filter((field) => field.type !== 'alias' && isVirtualField(field.field) === false)
			.map((field) => field.field) ?? []
	);
};

const exportSettings = reactive({
	limit: props.layoutQuery?.limit ?? defaultLimit,
	filter: props.filter,
	search: props.search,
	fields: sanitizeExportFields(props.layoutQuery?.fields) ?? getDefaultExportFields(),
	sort: `${primaryKeyField.value?.field ?? ''}`,
});

watch(
	fields,
	() => {
		exportSettings.fields = props.layoutQuery?.fields
			? sanitizeExportFields(props.layoutQuery.fields)
			: getDefaultExportFields();
	},
	{ immediate: true },
);

watch(
	() => props.layoutQuery,
	() => {
		exportSettings.limit = props.layoutQuery?.limit ?? defaultLimit;

		if (props.layoutQuery?.fields) {
			exportSettings.fields = sanitizeExportFields(props.layoutQuery.fields);
		} else {
			exportSettings.fields = getDefaultExportFields();
		}

		if (props.layoutQuery?.sort) {
			if (Array.isArray(props.layoutQuery.sort)) {
				exportSettings.sort = props.layoutQuery.sort[0];
			} else {
				exportSettings.sort = props.layoutQuery.sort;
			}
		}
	},
	{ immediate: true },
);

watch(
	[() => props.filter, () => props.search],
	([filter, search]) => {
		exportSettings.filter = filter;
		exportSettings.search = search;
	},
	{ immediate: true },
);

const format = ref('csv');
const location = ref('download');

const folder = ref<string | null>(
	settingsStore.settings?.default_exports_folder ?? settingsStore.settings?.storage_default_folder ?? null,
);

const lockedToFiles = ref<{ previousLocation: string } | null>(null);

const itemCountTotal = ref<number>();
const itemCount = ref<number>();
const itemCountLoading = ref(false);

const getItemCount = async () => {
	itemCountLoading.value = true;

	try {
		const aggregate = primaryKeyField.value?.field
			? {
					countDistinct: [primaryKeyField.value.field],
				}
			: {
					count: ['*'],
				};

		const response = await api.get(getEndpoint(collection.value), {
			params: {
				...pick(exportSettings, ['search', 'filter']),
				aggregate,
			},
		});

		let count;

		if (response.data.data?.[0]?.count) {
			count = Number(response.data.data[0].count);
		}

		if (response.data.data?.[0]?.countDistinct) {
			count = Number(response.data.data[0].countDistinct[primaryKeyField.value!.field]);
		}

		itemCount.value = count;
		return count;
	} finally {
		itemCountLoading.value = false;
	}
};

watch([() => exportSettings.search, () => exportSettings.filter], debounce(getItemCount, 250));

watch(
	() => exportSettings.limit,
	() => {
		if (exportSettings.limit < -1) {
			exportSettings.limit = -1;
		}

		if (
			exportSettings.limit !== null &&
			!Number.isNaN(exportSettings.limit) &&
			!Number.isInteger(exportSettings.limit)
		) {
			exportSettings.limit = Math.round(exportSettings.limit);
		}
	},
);

const exportCount = computed(() => {
	const limit = exportSettings.limit === null || exportSettings.limit === -1 ? Infinity : exportSettings.limit;
	return itemCount.value !== undefined ? Math.min(itemCount.value, limit) : limit;
});

const tooLargeToDownload = computed(() => exportCount.value > queryLimitMax || exportCount.value >= 2500);
const exportBlocked = computed(() => tooLargeToDownload.value && !createFilesAllowed.value);

const locationOptions = computed(() => [
	{ value: 'download', text: t('download_file') },
	...(createFilesAllowed.value ? [{ value: 'files', text: t('file_library') }] : []),
]);

watch(
	tooLargeToDownload,
	() => {
		if (tooLargeToDownload.value && createFilesAllowed.value) {
			lockedToFiles.value = {
				previousLocation: lockedToFiles.value?.previousLocation ?? location.value,
			};

			location.value = 'files';
		} else if (lockedToFiles.value) {
			location.value = lockedToFiles.value.previousLocation;
			lockedToFiles.value = null;
		}
	},
	{ immediate: true },
);

watch(primaryKeyField, (newVal) => {
	exportSettings.sort = newVal?.field ?? '';
});

const sortDirection = computed({
	get() {
		return exportSettings.sort.startsWith('-') ? 'DESC' : 'ASC';
	},
	set(newDirection: 'ASC' | 'DESC') {
		if (newDirection === 'ASC') {
			if (exportSettings.sort.startsWith('-')) {
				exportSettings.sort = exportSettings.sort.substring(1);
			}
		} else {
			if (exportSettings.sort.startsWith('-') === false) {
				exportSettings.sort = `-${exportSettings.sort}`;
			}
		}
	},
});

const sortField = computed({
	get() {
		if (exportSettings.sort.startsWith('-')) return exportSettings.sort.substring(1);
		return exportSettings.sort;
	},
	set(newSortField: string) {
		exportSettings.sort = newSortField;
	},
});

const exporting = ref(false);

async function openExportDialog() {
	itemCountTotal.value = await getItemCount();
	exportDialogActive.value = true;
}

function onChange(event: Event) {
	const files = (event.target as HTMLInputElement)?.files;

	if (files && files.length > 0) {
		file.value = files.item(0)!;
	}
}

function clearFileInput() {
	if (fileInput.value) fileInput.value.value = '';
	file.value = null;
}

function openFileBrowser() {
	fileInput.value?.click();
}

function importData() {
	uploadFile(file.value!);
}

function useUpload() {
	const uploading = ref(false);
	const importing = ref(false);
	const progress = ref(0);
	const background = ref(false);

	return { uploading, progress, importing, uploadFile, background };

	async function uploadFile(file: File) {
		uploading.value = true;
		importing.value = false;
		progress.value = 0;

		const formData = new FormData();
		formData.append('file', file);

		const params: Record<string, unknown> = {};

		if (background.value) {
			params.background = background.value;
		}

		try {
			await api.post(`/utils/import/${collection.value}`, formData, {
				params,
				onUploadProgress: (progressEvent: AxiosProgressEvent) => {
					const percentCompleted = Math.floor((progressEvent.loaded * 100) / progressEvent.total!);
					progress.value = percentCompleted;
					importing.value = percentCompleted === 100 ? true : false;
				},
			});

			clearFileInput();

			if (!background.value) {
				emit('refresh');

				notify({
					title: t('import_data_success', { filename: file.name }),
				});
			} else {
				notify({
					title: t('import_upload_success', { filename: file.name }),
				});
			}
		} catch (error: any) {
			const errors = error?.response?.data?.errors;
			const code = errors?.[0]?.extensions?.code;

			if (code === 'FAILED_VALIDATION' && Array.isArray(errors)) {
				errorDialogRows.value = errors;
				errorDialogActive.value = true;
			} else {
				unexpectedError(error);
			}
		} finally {
			uploading.value = false;
			importing.value = false;
			progress.value = 0;
		}
	}
}

function startExport() {
	if (exportBlocked.value) {
		return;
	}

	if (location.value === 'download') {
		exportDataLocal();
	} else {
		exportDataFiles();
	}
}

function exportDataLocal() {
	const endpoint = getEndpoint(collection.value);

	// usually getEndpoint contains leading slash, but here we need to remove it
	const url = getPublicURL() + endpoint.substring(1);

	const params: Record<string, unknown> = {
		export: format.value,
	};

	if (exportSettings.sort && exportSettings.sort !== '') params.sort = exportSettings.sort;
	if (exportSettings.fields) params.fields = exportSettings.fields;
	if (exportSettings.search) params.search = exportSettings.search;
	if (exportSettings.filter) params.filter = exportSettings.filter;
	if (exportSettings.search) params.search = exportSettings.search;

	params.limit = exportSettings.limit ? Math.min(exportSettings.limit, queryLimitMax) : -1;

	const exportUrl = api.getUri({
		url,
		params,
	});

	window.open(exportUrl);
}

async function exportDataFiles() {
	if (exporting.value) return;

	exporting.value = true;

	try {
		await api.post(`/utils/export/${collection.value}`, {
			query: {
				...exportSettings,
				...(exportSettings.sort && exportSettings.sort !== '' && { sort: [exportSettings.sort] }),
			},
			format: format.value,
			file: {
				folder: folder.value,
			},
		});

		exportDialogActive.value = false;

		notify({
			title: t('export_started'),
			text: t('export_started_copy'),
			type: 'success',
			icon: 'file_download',
		});
	} catch (error) {
		unexpectedError(error);
	} finally {
		exporting.value = false;
	}
}
</script>

<template>
	<SidebarDetail id="export" icon="import_export" :title="$t('import_export')">
		<div class="fields">
			<template v-if="createAllowed">
				<div class="field full">
					<div v-if="uploading || importing" class="uploading">
						<div class="type-text">
							<span>{{ importing ? $t('import_data_indeterminate') : $t('upload_file_indeterminate') }}</span>
							<span v-if="!importing">{{ progress }}%</span>
						</div>
						<VProgressLinear :indeterminate="importing" :value="progress" rounded />
					</div>
					<template v-else>
						<p class="type-label">{{ $t('label_import') }}</p>

						<VListItem v-tooltip="file && file.name" block clickable @click="openFileBrowser">
							<VListItemIcon>
								<div class="preview" :class="{ 'has-file': file }">
									<span v-if="fileExtension" class="extension">{{ fileExtension }}</span>
									<VIcon v-else name="folder_open" />
								</div>
							</VListItemIcon>

							<VListItemContent>
								<input
									id="import-file"
									ref="fileInput"
									type="file"
									accept="text/csv, application/json"
									hidden
									@change="onChange"
								/>

								<span class="import-file-text" :class="{ 'no-file': !file }">
									{{ file ? file.name : $t('import_data_input_placeholder') }}
								</span>
							</VListItemContent>

							<div class="item-actions">
								<VRemove v-if="file" deselect @action="clearFileInput" />

								<VIcon v-else name="attach_file" />
							</div>
						</VListItem>
					</template>
				</div>

				<div class="field full import-actions">
					<VButton small full-width :disabled="!file" :loading="uploading || importing" @click="importData">
						{{ $t('import_data_button') }}
					</VButton>

					<VCheckbox
						v-if="file"
						v-model="backgroundImport"
						class="background"
						small
						full-width
						:disabled="uploading || importing"
					>
						{{ $t('import_background') }}
					</VCheckbox>
				</div>

				<div class="field full">
					<VDivider />
				</div>
			</template>

			<div class="field full">
				<VButton small full-width @click="openExportDialog">
					{{ $t('export_items') }}
				</VButton>

				<button
					v-tooltip.bottom="
						!!onDownload ? $t('presentation_text_values_cannot_be_reimported') : $t('download_page_as_csv_unsupported')
					"
					class="download-local"
					:disabled="!onDownload"
					@click="onDownload"
				>
					{{ $t('download_page_as_csv') }}
				</button>
			</div>
		</div>

		<VDrawer
			v-model="exportDialogActive"
			:title="$t('export_items')"
			icon="import_export"
			persistent
			@cancel="exportDialogActive = false"
			@apply="startExport"
		>
			<template #actions:primary>
				<PrivateViewHeaderBarActionButton
					:label="location === 'download' ? $t('download_file') : $t('start_export')"
					:loading="exporting"
					:disabled="exportBlocked"
					:icon="location === 'download' ? 'download' : 'start'"
					@click="startExport"
				/>
			</template>

			<div class="export-fields">
				<div class="field half-left">
					<p class="type-label">{{ $t('format') }}</p>
					<VSelect
						v-model="format"
						:items="[
							{
								text: $t('csv'),
								value: 'csv',
							},
							{
								text: $t('csv_utf8'),
								value: 'csv_utf8',
							},
							{
								text: $t('json'),
								value: 'json',
							},
							{
								text: $t('xml'),
								value: 'xml',
							},
							{
								text: $t('yaml'),
								value: 'yaml',
							},
						]"
					/>
				</div>

				<div class="field half-right">
					<p class="type-label">{{ $t('limit') }}</p>
					<VInput v-model="exportSettings.limit" type="number" :min="-1" :step="1" :placeholder="$t('unlimited')" />
				</div>

				<div class="field half-left">
					<p class="type-label">{{ $t('export_location') }}</p>
					<VSelect v-model="location" :disabled="lockedToFiles !== null" :items="locationOptions" />
				</div>

				<div class="field half-right">
					<p class="type-label">{{ $t('folder') }}</p>
					<FolderPicker v-if="location === 'files' && readFoldersAllowed" v-model="folder" type="files" />
					<VNotice v-else-if="location === 'files'" class="folder-not-selectable-notice">
						{{ folder ? $t('exporting_folder_not_selectable') : $t('exporting_folder_root') }}
					</VNotice>
					<VNotice v-else>{{ $t('not_available_for_local_downloads') }}</VNotice>
				</div>

				<VNotice class="full" :type="exportBlocked ? 'danger' : lockedToFiles ? 'warning' : undefined">
					<div>
						<p v-if="itemCountLoading">
							{{ $t('loading') }}
						</p>

						<p v-else-if="exportCount === 0">
							{{ $t('exporting_no_items_to_export') }}
						</p>

						<p v-else-if="itemCountTotal && exportCount >= itemCountTotal">
							{{
								$t('exporting_all_items_in_collection', {
									total: itemCountTotal ? n(itemCountTotal) : '??',
									collection: collectionInfo?.name,
								})
							}}
						</p>

						<p v-else-if="itemCountTotal && exportCount < itemCountTotal">
							{{
								$t('exporting_limited_items_in_collection', {
									count: n(exportCount),
									total: itemCountTotal ? n(itemCountTotal) : '??',
									collection: collectionInfo?.name,
								})
							}}
						</p>

						<p v-if="exportBlocked" class="export-blocked-hint">
							{{ $t('exporting_too_large_to_download') }}
						</p>

						<p v-else-if="lockedToFiles">
							{{ $t('exporting_library_hint_forced', { format: $t(format) }) }}
						</p>

						<p v-else-if="location === 'files'">
							{{ $t('exporting_library_hint', { format: $t(format) }) }}
						</p>

						<p v-else>
							{{ $t('exporting_download_hint', { format: $t(format) }) }}
						</p>
					</div>
				</VNotice>

				<VNotice v-if="location === 'files'" class="full files-access-notice" type="warning">
					<I18nT keypath="exporting_library_access_warning" tag="span">
						<template #docs>
							<a :href="DIRECTUS_SECURITY_BEST_PRACTICES_URL" target="_blank" rel="noopener noreferrer">
								{{ $t('public_policy_warning_docs_link') }}
							</a>
						</template>
					</I18nT>
				</VNotice>

				<VDivider />

				<div class="field half-left">
					<p class="type-label">{{ $t('sort_field') }}</p>
					<InterfaceSystemField
						:value="sortField"
						:collection-name="collection"
						allow-primary-key
						@input="sortField = $event ?? ''"
					/>
				</div>
				<div class="field half-right">
					<p class="type-label">{{ $t('sort_direction') }}</p>
					<VSelect
						v-model="sortDirection"
						:items="[
							{ value: 'ASC', text: $t('sort_asc') },
							{ value: 'DESC', text: $t('sort_desc') },
						]"
					/>
				</div>

				<div class="field full">
					<p class="type-label">{{ $t('full_text_search') }}</p>
					<VInput v-model="exportSettings.search" :placeholder="$t('search')" />
				</div>
				<div class="field full">
					<p class="type-label">{{ $t('filter') }}</p>
					<InterfaceSystemFilter
						:value="exportSettings.filter"
						:collection-name="collection"
						@input="exportSettings.filter = $event"
					/>
				</div>
				<div class="field full">
					<p class="type-label">{{ $t('field', 2) }}</p>
					<InterfaceSystemFields
						:value="exportSettings.fields"
						:collection-name="collection"
						:field-filter="isExportableField"
						allow-select-all
						@input="exportSettings.fields = $event"
					/>
				</div>
			</div>
		</VDrawer>

		<ImportErrorDialog v-model="errorDialogActive" :errors="errorDialogRows" :collection="collection" />
	</SidebarDetail>
</template>

<style lang="scss" scoped>
@use '@/styles/mixins';

.v-list-item {
	&:focus-within,
	&:focus-visible {
		outline: var(--focus-ring-width) solid var(--theme--form--field--input--focus-ring-color);
		outline-offset: var(--focus-ring-offset-invert);
	}
}

.item-actions {
	@include mixins.list-interface-item-actions;
}

.fields,
.export-fields {
	@include mixins.form-grid;

	.v-divider {
		grid-column: 1 / span 2;
	}
}

.fields {
	--theme--form--row-gap: 1.375rem;

	.type-label {
		font-size: 0.8125rem;
	}
}

.import-actions {
	display: flex;
	flex-direction: column;
	gap: 0.125rem;
}

.export-fields {
	--folder-picker-background-color: var(--theme--background-subdued);
	--folder-picker-color: var(--theme--background-normal);

	margin-block-start: 1.375rem;
	padding: var(--content-padding);
}

.files-access-notice a {
	text-decoration: underline;
	color: var(--theme--primary);
}

.v-checkbox {
	inline-size: 100%;
	margin-block-start: 0.4375rem;
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}

.uploading {
	--v-progress-linear-color: var(--white);
	--v-progress-linear-background-color: rgb(255 255 255 / 0.25);

	display: flex;
	flex-direction: column;
	justify-content: center;
	block-size: var(--theme--form--field--input--height);
	padding: var(--theme--form--field--input--padding);
	padding-block: 0;
	color: var(--white);
	background-color: var(--theme--primary);
	border: var(--theme--border-width) solid var(--theme--primary);
	border-radius: var(--theme--border-radius);

	.type-text {
		display: flex;
		justify-content: space-between;
		margin-block-end: 0.25rem;
		color: var(--white);
	}

	.v-progress-linear {
		margin-block-end: 0.25rem;
	}
}

.preview {
	--v-icon-color: var(--theme--foreground-subdued);

	display: flex;
	align-items: center;
	justify-content: center;
	inline-size: 2.25rem;
	block-size: 2.25rem;
	margin-inline-start: -0.4375rem;
	overflow: hidden;
	background-color: var(--theme--background-normal);
	border-radius: var(--theme--border-radius);

	&.has-file {
		background-color: var(--theme--primary-background);
	}
}

.extension {
	color: var(--theme--primary);
	font-weight: 600;
	font-size: 0.625rem;
	text-transform: uppercase;
}

.import-file-text {
	flex-grow: 1;
	overflow: hidden;
	line-height: normal;
	white-space: nowrap;
	text-overflow: ellipsis;

	&.no-file {
		color: var(--theme--foreground-subdued);
	}
}

:deep(.v-button) .button:disabled {
	--v-button-background-color-disabled: var(--theme--background-accent);
}

.download-local {
	color: var(--theme--foreground-subdued);
	text-align: center;
	display: block;
	inline-size: 100%;
	margin-block-start: 0.4375rem;
	transition: color var(--fast) var(--transition);

	&:hover {
		color: var(--theme--primary);
	}

	&:disabled {
		color: var(--theme--foreground-subdued);
		cursor: not-allowed;
	}
}
</style>
