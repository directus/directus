<script setup lang="ts">
import { INACTIVE_LICENSE_STATUS } from '@directus/constants';
import { Field, Filter, FlowRaw, Item } from '@directus/types';
import { getDateTimeFormatted } from '@directus/utils';
import { StorageSerializers, useLocalStorage } from '@vueuse/core';
import { saveAs } from 'file-saver';
import { isObject, sortBy } from 'lodash-es';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, RouterView } from 'vue-router';
import FlowsNavigation from './components/navigation.vue';
import FlowDrawer from './flow-drawer.vue';
import { createFlowExport, createFlowImport, FlowImportError, parseFlowExport } from './flow-import-export';
import { navigateToFolder } from './navigate-to-folder';
import { getTriggers } from './triggers';
import { useDuplicate } from './use-duplicate';
import api from '@/api';
import VButton from '@/components/v-button.vue';
import VCardActions from '@/components/v-card-actions.vue';
import VCardText from '@/components/v-card-text.vue';
import VCardTitle from '@/components/v-card-title.vue';
import VCard from '@/components/v-card.vue';
import VDialog from '@/components/v-dialog.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VInfo from '@/components/v-info.vue';
import VInput from '@/components/v-input.vue';
import VListItemContent from '@/components/v-list-item-content.vue';
import VListItemIcon from '@/components/v-list-item-icon.vue';
import VListItem from '@/components/v-list-item.vue';
import VList from '@/components/v-list.vue';
import VMenu from '@/components/v-menu.vue';
import { Header, Sort } from '@/components/v-table/types';
import VTable from '@/components/v-table/v-table.vue';
import { useFolders } from '@/composables/use-folders';
import { useMoveToFolder } from '@/composables/use-move-to-folder';
import { useCollectionPermissions } from '@/composables/use-permissions';
import DisplayFormattedValue from '@/displays/formatted-value/formatted-value.vue';
import DisplayLabels from '@/displays/labels/labels.vue';
import { router } from '@/router';
import { useFlowsStore } from '@/stores/flows';
import { useLicenseStore } from '@/stores/license';
import { useRelationsStore } from '@/stores/relations';
import { extractErrorCode } from '@/utils/extract-error-code';
import { filterItems } from '@/utils/filter-items';
import { notify } from '@/utils/notify';
import { parseFilter } from '@/utils/parse-filter';
import { translate } from '@/utils/translate-literal';
import { unexpectedError } from '@/utils/unexpected-error';
import { PrivateView, PrivateViewHeaderBarActionButton } from '@/views/private';
import AddFolder from '@/views/private/components/add-folder.vue';
import BasicImportSidebarDetail from '@/views/private/components/basic-import-sidebar-detail.vue';
import FolderPicker from '@/views/private/components/folder-picker.vue';
import EntitlementLimitModal from '@/views/private/components/license/entitlement-limit-modal.vue';
import EntitlementRemaining from '@/views/private/components/license/entitlement-remaining.vue';
import MaxCapacityAlert from '@/views/private/components/license/max-capacity-alert.vue';
import SearchInput from '@/views/private/components/search-input.vue';

const { t } = useI18n();

const props = defineProps<{
	folder?: string;
}>();

const { createAllowed, updateAllowed, deleteAllowed } = useCollectionPermissions('directus_flows');
const { createAllowed: operationsCreateAllowed } = useCollectionPermissions('directus_operations');

const { createAllowed: createFolderAllowed } = useCollectionPermissions('directus_folders');

const licenseStore = useLicenseStore();

const duplicateAllowed = computed(() => createAllowed.value && operationsCreateAllowed.value);

const confirmDelete = ref<FlowRaw | null>(null);
const deletingFlow = ref(false);
const editFlow = ref<string | undefined>();
const flowsLimitModalOpen = ref(false);

function openCreateFlow() {
	if (!licenseStore.limits.flows.hasRemaining) {
		flowsLimitModalOpen.value = true;
		return;
	}

	editFlow.value = '+';
}

const conditionalFormatting = ref([
	{
		operator: 'eq',
		value: 'active',
		text: t('active'),
		color: 'var(--foreground-inverted)',
		background: 'var(--theme--primary)',
	},
	{
		operator: 'eq',
		value: 'inactive',
		text: t('inactive'),
		color: 'var(--theme--foreground-subdued)',
		background: 'var(--theme--background-normal)',
	},
	{
		operator: 'eq',
		value: INACTIVE_LICENSE_STATUS,
		text: t('inactive_license'),
		color: 'var(--theme--foreground-subdued)',
		background: 'var(--theme--background-normal)',
	},
]);

const tableHeaders = ref<Header[]>([
	{
		text: '',
		value: 'icon',
		width: 42,
		sortable: false,
		align: 'left',
		description: null,
	},
	{
		text: t('folder'),
		value: 'folder',
		width: 140,
		sortable: true,
		align: 'left',
		description: null,
	},
	{
		text: t('status'),
		value: 'status',
		width: 100,
		sortable: true,
		align: 'left',
		description: null,
	},
	{
		text: t('trigger_type'),
		value: 'trigger',
		width: 150,
		sortable: true,
		align: 'left',
		description: null,
	},
	{
		text: t('name'),
		value: 'name',
		width: 200,
		sortable: true,
		align: 'left',
		description: null,
	},
	{
		text: t('description'),
		value: 'description',
		width: null,
		flex: 1,
		sortable: false,
		align: 'left',
		description: null,
	},
]);

const internalSort = ref<Sort>({ by: 'name', desc: false });

const { triggers } = getTriggers();

const triggerNames = new Map(triggers.map((trigger) => [trigger.id, trigger.name]));

const triggerChoices = triggers.map((trigger) => ({
	value: trigger.id,
	text: trigger.name,
	icon: trigger.icon,
	color: trigger.color,
	foreground: null,
	background: null,
}));

const flowsStore = useFlowsStore();

const search = useLocalStorage<string | null>('directus-flows-search', null);

const filter = useLocalStorage<Filter | null>('directus-flows-filter', null, {
	serializer: StorageSerializers.object,
});

const { folders } = useFolders('flows');

const relationsStore = useRelationsStore();

const foldersById = computed(() => new Map((folders.value ?? []).map((folder) => [folder.id, folder])));

const title = computed(() => (props.folder ? foldersById.value.get(props.folder)?.name : undefined) ?? t('flows'));

const visibleHeaders = computed<Header[]>({
	get: () => (props.folder ? tableHeaders.value.filter((header) => header.value !== 'folder') : tableHeaders.value),
	set: (headers) => {
		const folderHeader = tableHeaders.value.find((header) => header.value === 'folder');

		if (!folderHeader || headers.some((header) => header.value === 'folder')) {
			tableHeaders.value = headers;
			return;
		}

		const statusIndex = headers.findIndex((header) => header.value === 'status');
		const insertIndex = statusIndex === -1 ? headers.length : statusIndex;
		tableHeaders.value = [...headers.slice(0, insertIndex), folderHeader, ...headers.slice(insertIndex)];
	},
});

function getFolderPath(folderId: string | null): string[] {
	const names: string[] = [];
	let current = folderId ? foldersById.value.get(folderId) : undefined;

	while (current && names.length <= foldersById.value.size) {
		names.unshift(current.name);
		current = current.parent ? foldersById.value.get(current.parent) : undefined;
	}

	return names;
}

function getFolderLabel(path: string[]): string {
	return `${path.length > 1 ? '…' : ''}/${path.at(-1) ?? ''}`;
}

// Relations we can resolve client-side, so can filter on: whitelists the field and hydrates its foreign key.
const FILTERABLE_RELATIONS: Record<string, (flow: FlowRaw) => Item | null> = {
	folder: (flow) => (flow.folder ? (foldersById.value.get(flow.folder) ?? null) : null),
};

function isFilterableField(field: Field) {
	if (relationsStore.getRelationsForField(field.collection, field.field).length === 0) {
		return true;
	}

	return field.collection === 'directus_flows' && field.field in FILTERABLE_RELATIONS;
}

// Test for at least one real rule, since an empty group like `{ _and: [{ _and: [] }] }` is truthy but matches everything
function filterHasRules(node: Filter | null): boolean {
	if (!node) return false;

	return Object.entries(node).some(([key, value]) => {
		if (key === '_and' || key === '_or') {
			return Array.isArray(value) && value.some((child) => filterHasRules(child));
		}

		// A leaf operator (e.g. `_contains`, `_eq`) is a real rule; otherwise descend into the field object
		return key.startsWith('_') || (isObject(value) && filterHasRules(value as Filter));
	});
}

const hasQuery = computed(() => Boolean(search.value) || filterHasRules(filter.value));

function clearFilters() {
	search.value = null;
	filter.value = null;
}

const flows = computed(() => {
	const source = props.folder ? flowsStore.flows.filter((flow) => flow.folder === props.folder) : flowsStore.flows;

	// Translate before searching/filtering so both run against the name the user actually sees
	let result = source.map((flow) => ({ ...flow, name: translate(flow.name) }));

	if (filter.value) {
		// Resolve the relations we support so filter rules can target the related object, not just its key
		const hydrated = result.map((flow) => ({
			...flow,
			...Object.fromEntries(Object.entries(FILTERABLE_RELATIONS).map(([key, resolve]) => [key, resolve(flow)])),
		}));

		const matchedIds = new Set(filterItems(hydrated, parseFilter(filter.value)).map((flow) => flow.id));

		result = result.filter((flow) => matchedIds.has(flow.id));
	}

	if (search.value) {
		const query = search.value.toLowerCase();

		result = result.filter((flow) => {
			return flow.name?.toLowerCase().includes(query) || flow.description?.toLowerCase().includes(query);
		});
	}

	const { by } = internalSort.value;

	const sortedFlows = sortBy(result, [sortIteratee(by)]);
	return internalSort.value.desc ? sortedFlows.reverse() : sortedFlows;
});

function sortIteratee(by: string | null) {
	if (by === 'trigger') {
		return (flow: FlowRaw) => (flow.trigger ? triggerNames.get(flow.trigger) : undefined);
	}

	if (by === 'folder') {
		return (flow: FlowRaw) => getFolderPath(flow.folder).join('/');
	}

	return by;
}

function updateSort(sort: Sort | null) {
	internalSort.value = sort ?? { by: 'name', desc: false };
}

const duplicateDialogActive = ref(false);
const duplicateSource = ref<FlowRaw | null>(null);
const duplicateName = ref('');

const { duplicating, duplicate } = useDuplicate({
	source: duplicateSource,
	name: duplicateName,
	onSuccess: async () => {
		duplicateDialogActive.value = false;
		await flowsStore.hydrate();
		licenseStore.hydrate();
	},
});

// Copies are always created inactive, and inactive Flows don't count against the license limit
function openDuplicateFlow(item: FlowRaw) {
	duplicateSource.value = item;
	duplicateName.value = `${item.name} (copy)`;
	duplicateDialogActive.value = true;
}

function exportFlows(ids: string[]) {
	// Table rows carry a translated name, so export the stored Flows to keep `$t:` literals intact
	const flows = flowsStore.flows.filter(({ id }) => ids.includes(id));
	const filename = flows.length === 1 ? `flow-${flows[0]!.id}.json` : `flows-${getDateTimeFormatted()}.json`;

	saveAs(
		new Blob([JSON.stringify(createFlowExport(flows), null, 2)], { type: 'application/json;charset=utf-8' }),
		filename,
	);
}

async function importFlows(file: File) {
	try {
		const flowImport = createFlowImport(parseFlowExport(await file.text()), props.folder ?? null);

		const form = new FormData();
		form.append('file', new Blob([JSON.stringify(flowImport)], { type: 'application/json' }), 'flows.json');

		await api.post('/utils/import', form, { params: { mode: 'add' } });
		await flowsStore.hydrate();
		notify({ title: t('flow_import_success'), type: 'success' });
		return true;
	} catch (error) {
		if (error instanceof FlowImportError) {
			notify({ title: t('flow_import_failed'), text: t(error.translationKey), type: 'error', dialog: true });
		} else {
			unexpectedError(error);
		}

		return false;
	}
}

const selectedKeys = ref<string[]>([]);

// The same component renders every folder, so drop the selection when the folder changes to avoid
// acting on flows that are no longer in view
watch(
	() => props.folder,
	() => (selectedKeys.value = []),
);

// Narrowing the list can hide selected flows, so drop the selection to avoid acting on out-of-view rows
watch([search, filter], () => (selectedKeys.value = []));

const moveDialogActive = ref(false);
const moveKeys = ref<string[]>([]);
const moveTarget = ref<string | null>(null);

const { moving, move } = useMoveToFolder({
	collection: 'flows',
	onSuccess: async () => {
		moveDialogActive.value = false;
		selectedKeys.value = selectedKeys.value.filter((key) => !moveKeys.value.includes(key));
		moveKeys.value = [];
		moveTarget.value = null;
		await flowsStore.hydrate();
	},
});

function openMoveToFolder(keys: string[], target: string | null = props.folder ?? null) {
	moveKeys.value = keys;
	moveTarget.value = target;
	moveDialogActive.value = true;
}

function applyMoveToFolder() {
	return move(moveKeys.value, moveTarget.value);
}

function navigateToFlow({ item: flow, event }: { item: FlowRaw; event: MouseEvent }) {
	const route = { name: 'flows-item', params: { primaryKey: flow.id } };

	if (event.ctrlKey || event.metaKey || event.button === 1) {
		window.open(router.resolve(route).href, '_blank');
	} else {
		router.push(route);
	}
}

async function deleteFlow() {
	if (!confirmDelete.value || deletingFlow.value) return;

	deletingFlow.value = true;

	try {
		await api.delete(`/flows/${confirmDelete.value.id}`);
		await flowsStore.hydrate();
		licenseStore.hydrate();
		confirmDelete.value = null;
	} catch (error) {
		unexpectedError(error);
	} finally {
		deletingFlow.value = false;
	}
}

const confirmBatchDelete = ref(false);
const batchDeleting = ref(false);

async function batchDelete() {
	if (batchDeleting.value) return;

	batchDeleting.value = true;

	try {
		await api.delete('/flows', { data: selectedKeys.value });
		await flowsStore.hydrate();
		licenseStore.hydrate();
		selectedKeys.value = [];
	} catch (error) {
		unexpectedError(error);
	} finally {
		confirmBatchDelete.value = false;
		batchDeleting.value = false;
	}
}

const selectedFlows = computed(() => flowsStore.flows.filter(({ id }) => selectedKeys.value.includes(id)));
const canActivateSelected = computed(() => selectedFlows.value.some(({ status }) => status !== 'active'));
const canDeactivateSelected = computed(() => selectedFlows.value.some(({ status }) => status === 'active'));
const updatingStatus = ref(false);

async function setFlowsStatus(keys: string[], status: 'active' | 'inactive') {
	// Only send Flows that change
	const changedKeys = flowsStore.flows
		.filter((flow) => keys.includes(flow.id) && flow.status !== status)
		.map(({ id }) => id);

	if (changedKeys.length === 0 || updatingStatus.value) {
		return;
	}

	updatingStatus.value = true;

	try {
		await api.patch('/flows', { keys: changedKeys, data: { status } });
		await flowsStore.hydrate();
		licenseStore.hydrate();
	} catch (error) {
		// Activating a Flow beyond the license limit is a plan problem, not an unexpected one
		if (extractErrorCode(error) === 'LIMIT_EXCEEDED') {
			flowsLimitModalOpen.value = true;
		} else {
			unexpectedError(error);
		}
	} finally {
		updatingStatus.value = false;
	}
}

function onFlowDrawerCompletion(id: string) {
	if (editFlow.value === '+') {
		router.push({ name: 'flows-item', params: { primaryKey: id } });
	}

	editFlow.value = undefined;
}
</script>

<template>
	<PrivateView :title="title" icon="bolt">
		<template #navigation>
			<FlowsNavigation :current-folder="folder" />
		</template>

		<template #actions>
			<SearchInput
				v-model="search"
				v-model:filter="filter"
				collection="directus_flows"
				:include-json-function="false"
				:relational-field-selectable="false"
				:field-filter="isFilterableField"
				:placeholder="$t('search_flow')"
			/>

			<PrivateViewHeaderBarActionButton
				v-if="canActivateSelected"
				v-tooltip.bottom="updateAllowed ? $t('set_flows_active') : $t('not_allowed')"
				:aria-label="$t('set_flows_active')"
				:disabled="updateAllowed !== true || updatingStatus"
				icon="check"
				variant="ghost"
				@click="setFlowsStatus(selectedKeys, 'active')"
			/>
			<PrivateViewHeaderBarActionButton
				v-if="canDeactivateSelected"
				v-tooltip.bottom="updateAllowed ? $t('set_flows_inactive') : $t('not_allowed')"
				:aria-label="$t('set_flows_inactive')"
				:disabled="updateAllowed !== true || updatingStatus"
				icon="block"
				variant="ghost"
				@click="setFlowsStatus(selectedKeys, 'inactive')"
			/>
			<AddFolder type="flows" :parent="folder" :disabled="createFolderAllowed !== true" @created="navigateToFolder" />
			<PrivateViewHeaderBarActionButton
				v-if="selectedKeys.length > 0"
				v-tooltip.bottom="$t('move_to_folder')"
				icon="folder_move"
				variant="ghost"
				@click="openMoveToFolder(selectedKeys)"
			/>
			<PrivateViewHeaderBarActionButton
				v-if="selectedKeys.length > 0"
				v-tooltip.bottom="$t('export_flows')"
				icon="download"
				variant="ghost"
				@click="exportFlows(selectedKeys)"
			/>
			<VDialog
				v-if="selectedKeys.length > 0"
				v-model="confirmBatchDelete"
				@esc="confirmBatchDelete = false"
				@apply="batchDelete"
			>
				<template #activator="{ on }">
					<PrivateViewHeaderBarActionButton
						v-tooltip.bottom="deleteAllowed ? $t('delete_label') : $t('not_allowed')"
						:aria-label="$t('delete_label')"
						:disabled="deleteAllowed !== true"
						kind="danger"
						variant="ghost"
						icon="delete"
						@click="on"
					/>
				</template>

				<VCard>
					<VCardTitle>{{ $t('batch_delete_confirm', selectedKeys.length) }}</VCardTitle>

					<VCardActions>
						<VButton secondary @click="confirmBatchDelete = false">{{ $t('cancel') }}</VButton>
						<VButton kind="danger" :loading="batchDeleting" @click="batchDelete">{{ $t('delete_label') }}</VButton>
					</VCardActions>
				</VCard>
			</VDialog>
			<EntitlementRemaining entitlement-key="flows" />
		</template>

		<template #actions:primary>
			<PrivateViewHeaderBarActionButton
				:tooltip="createAllowed ? undefined : $t('not_allowed')"
				:label="$t('create')"
				:disabled="createAllowed === false"
				icon="add"
				@click="openCreateFlow"
			/>
		</template>

		<VInfo v-if="flows.length === 0 && !hasQuery" icon="bolt" :title="$t('no_flows')" center>
			{{ $t('no_flows_copy') }}

			<template v-if="createAllowed" #append>
				<VButton @click="openCreateFlow">{{ $t('create_flow') }}</VButton>
			</template>
		</VInfo>

		<VInfo v-else-if="flows.length === 0" icon="search" :title="$t('no_results')" center>
			{{ $t('no_results_copy') }}

			<template #append>
				<VButton @click="clearFilters">{{ $t('clear_filters') }}</VButton>
			</template>
		</VInfo>

		<div v-else class="padding-box">
			<MaxCapacityAlert v-if="!licenseStore.limits.flows.hasRemaining" entitlement-key="flows" />

			<VTable
				v-model:headers="visibleHeaders"
				v-model="selectedKeys"
				:items="flows"
				:sort="internalSort"
				show-select="multiple"
				selection-use-keys
				show-resize
				fixed-header
				@click:row="navigateToFlow"
				@update:sort="updateSort($event)"
			>
				<template #[`item.icon`]="{ item }">
					<VIcon class="icon" :name="item.icon ?? 'bolt'" :color="item.color ?? 'var(--theme--primary)'" />
				</template>

				<template #[`item.status`]="{ item }">
					<DisplayFormattedValue
						type="string"
						:item="item"
						:value="item.status"
						:conditional-formatting="conditionalFormatting"
					/>
				</template>

				<template #[`item.trigger`]="{ item }">
					<DisplayLabels v-if="item.trigger" type="string" :value="item.trigger" :choices="triggerChoices" />
				</template>

				<template #[`item.folder`]="{ item }">
					<RouterLink
						v-if="item.folder && foldersById.has(item.folder)"
						v-tooltip="`/${getFolderPath(item.folder).join('/')}`"
						class="folder-link"
						:to="{ name: 'flows-folder', params: { folder: item.folder } }"
						@click.stop
					>
						{{ getFolderLabel(getFolderPath(item.folder)) }}
					</RouterLink>
					<span v-else class="folder-root">/</span>
				</template>

				<template #item-append="{ item }">
					<VMenu placement="left-start" show-arrow>
						<template #activator="{ toggle }">
							<VIcon
								name="more_vert"
								class="ctx-toggle"
								clickable
								:aria-label="$t('aria.more_options')"
								@click="toggle"
							/>
						</template>

						<VList>
							<VListItem
								:disabled="updateAllowed !== true || updatingStatus"
								clickable
								@click="setFlowsStatus([item.id], item.status === 'active' ? 'inactive' : 'active')"
							>
								<template v-if="item.status === 'active'">
									<VListItemIcon><VIcon name="block" /></VListItemIcon>
									<VListItemContent>{{ $t('set_flow_inactive') }}</VListItemContent>
								</template>
								<template v-else>
									<VListItemIcon><VIcon name="check" /></VListItemIcon>
									<VListItemContent>{{ $t('set_flow_active') }}</VListItemContent>
								</template>
							</VListItem>

							<VListItem clickable @click="editFlow = item.id">
								<VListItemIcon>
									<VIcon name="edit" outline />
								</VListItemIcon>
								<VListItemContent>
									{{ $t('edit_flow') }}
								</VListItemContent>
							</VListItem>

							<VListItem clickable @click="openMoveToFolder([item.id], item.folder)">
								<VListItemIcon>
									<VIcon name="folder_move" />
								</VListItemIcon>
								<VListItemContent>
									{{ $t('move_to_folder') }}
								</VListItemContent>
							</VListItem>

							<VListItem :disabled="!duplicateAllowed" clickable @click="openDuplicateFlow(item)">
								<VListItemIcon>
									<VIcon name="content_copy" />
								</VListItemIcon>
								<VListItemContent>
									{{ $t('duplicate_flow') }}
								</VListItemContent>
							</VListItem>

							<VListItem clickable @click="exportFlows([item.id])">
								<VListItemIcon>
									<VIcon name="file_download" />
								</VListItemIcon>
								<VListItemContent>
									{{ $t('export_flow') }}
								</VListItemContent>
							</VListItem>

							<VListItem class="danger" clickable @click="confirmDelete = item">
								<VListItemIcon>
									<VIcon name="delete" outline />
								</VListItemIcon>
								<VListItemContent>
									{{ $t('delete_flow') }}
								</VListItemContent>
							</VListItem>
						</VList>
					</VMenu>
				</template>
			</VTable>
		</div>

		<VDialog v-model="moveDialogActive" @esc="moveDialogActive = false" @apply="applyMoveToFolder">
			<VCard>
				<VCardTitle>{{ $t('move_to_folder') }}</VCardTitle>
				<VCardText>
					<FolderPicker v-model="moveTarget" type="flows" :root-label="$t('all_flows')" />
				</VCardText>
				<VCardActions>
					<VButton secondary @click="moveDialogActive = false">{{ $t('cancel') }}</VButton>
					<VButton :loading="moving" @click="applyMoveToFolder">{{ $t('save') }}</VButton>
				</VCardActions>
			</VCard>
		</VDialog>

		<VDialog :model-value="!!confirmDelete" @esc="confirmDelete = null" @apply="deleteFlow">
			<VCard>
				<VCardTitle>{{ $t('flow_delete_confirm', { flow: confirmDelete!.name }) }}</VCardTitle>

				<VCardActions>
					<VButton secondary @click="confirmDelete = null">
						{{ $t('cancel') }}
					</VButton>
					<VButton danger :loading="deletingFlow" @click="deleteFlow">
						{{ $t('delete_label') }}
					</VButton>
				</VCardActions>
			</VCard>
		</VDialog>

		<VDialog v-model="duplicateDialogActive" @esc="duplicateDialogActive = false" @apply="duplicate">
			<VCard>
				<VCardTitle>{{ $t('duplicate_flow') }}</VCardTitle>
				<VCardText>
					<VInput v-model="duplicateName" autofocus />
				</VCardText>
				<VCardActions>
					<VButton secondary @click="duplicateDialogActive = false">{{ $t('cancel') }}</VButton>
					<VButton :disabled="!duplicateName.trim()" :loading="duplicating" @click="duplicate">
						{{ $t('duplicate') }}
					</VButton>
				</VCardActions>
			</VCard>
		</VDialog>

		<template #sidebar>
			<BasicImportSidebarDetail
				collection="directus_flows"
				accept="application/json,.json"
				:placeholder="$t('flow_import_input_placeholder')"
				:import-handler="importFlows"
			/>
		</template>

		<FlowDrawer
			:active="editFlow !== undefined"
			:primary-key="editFlow"
			:folder="folder"
			@cancel="editFlow = undefined"
			@done="onFlowDrawerCompletion"
		/>

		<RouterView name="add" />

		<EntitlementLimitModal v-model="flowsLimitModalOpen" entitlement-key="flows" is-admin />
	</PrivateView>
</template>

<style lang="scss" scoped>
.padding-box {
	padding: var(--content-padding);
	padding-block-start: var(--content-padding-top-table);
}

.ctx-toggle {
	--v-icon-color: var(--theme--foreground-subdued);
	--v-icon-color-hover: var(--theme--foreground);
}

.folder-link {
	color: var(--theme--primary);

	&:hover {
		text-decoration: underline;
	}
}

.folder-root {
	color: var(--theme--foreground-subdued);
}

.v-list-item.danger {
	--v-list-item-color: var(--theme--danger);
	--v-list-item-color-hover: var(--theme--danger);
	--v-list-item-icon-color: var(--theme--danger);
}

.header-icon {
	--v-button-color-disabled: var(--theme--primary);
	--v-button-background-color-disabled: var(--theme--primary-background);
}
</style>
