<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';
import RelatedCollectionSelect from '../shared/related-collection-select.vue';
import RelatedFieldSelect from '../shared/related-field-select.vue';
import { syncFieldDetailStoreProperty, useFieldDetailStore } from '../store';
import VCheckbox from '@/components/v-checkbox.vue';
import VDivider from '@/components/v-divider.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VInput from '@/components/v-input.vue';
import VNotice from '@/components/v-notice.vue';
import VSelect from '@/components/v-select/v-select.vue';
import { useFieldsStore } from '@/stores/fields';
import { useRelationsStore } from '@/stores/relations';

const { t } = useI18n();

const fieldDetailStore = useFieldDetailStore();
const relationsStore = useRelationsStore();
const fieldsStore = useFieldsStore();

const { collection, editing, generationInfo } = storeToRefs(fieldDetailStore);

const sortField = syncFieldDetailStoreProperty('relations.o2m.meta.sort_field');
const junctionCollection = syncFieldDetailStoreProperty('relations.o2m.collection');
const junctionFieldCurrent = syncFieldDetailStoreProperty('relations.o2m.field');
const junctionFieldRelated = syncFieldDetailStoreProperty('relations.m2o.field');
const relatedCollection = syncFieldDetailStoreProperty('relations.m2o.related_collection');
const autoGenerateJunctionRelation = syncFieldDetailStoreProperty('autoGenerateJunctionRelation');
const onDeleteCurrent = syncFieldDetailStoreProperty('relations.o2m.schema.on_delete');
const onDeleteRelated = syncFieldDetailStoreProperty('relations.m2o.schema.on_delete');
const deselectAction = syncFieldDetailStoreProperty('relations.o2m.meta.one_deselect_action');
const correspondingField = syncFieldDetailStoreProperty('fields.corresponding');
const correspondingFieldKey = syncFieldDetailStoreProperty('fields.corresponding.field');

const isExisting = computed(() => editing.value !== '+');

const currentPrimaryKey = computed(() => fieldsStore.getPrimaryKeyFieldForCollection(collection.value!)?.field);

const relatedPrimaryKey = computed(
	() => fieldsStore.getPrimaryKeyFieldForCollection(relatedCollection.value)?.field ?? 'id',
);

const hasCorresponding = computed({
	get() {
		return !!correspondingField.value;
	},
	set(enabled: boolean) {
		if (enabled) {
			correspondingField.value = {
				field: collection.value,
				collection: relatedCollection.value,
				type: 'alias',
				meta: {
					special: ['m2m'],
					interface: 'list-m2m',
				},
			};
		} else {
			correspondingField.value = null;
		}
	},
});

const correspondingLabel = computed(() => {
	if (junctionCollection.value) {
		return t('add_m2m_to_collection', { collection: relatedCollection.value });
	}

	return t('add_field_related');
});

const unsortableJunctionFields = computed(() => {
	const fields = [];

	if (junctionCollection.value) {
		const relations = relationsStore.getRelationsForCollection(junctionCollection.value);
		fields.push(...relations.map((field) => field.field));
	}

	return fields;
});

const uid = useId();
</script>

<template>
	<div>
		<div class="grid">
			<div class="field">
				<div :id="`${uid}-this-collection`" class="type-label">{{ $t('this_collection') }}</div>
				<VInput disabled :model-value="collection" :aria-labelledby="`${uid}-this-collection`" />
			</div>

			<div class="field">
				<div :id="`${uid}-junction-collection`" class="type-label">{{ $t('junction_collection') }}</div>

				<RelatedCollectionSelect
					v-model="junctionCollection"
					:disabled="autoGenerateJunctionRelation || isExisting"
					:aria-labelledby="`${uid}-junction-collection`"
				/>
			</div>

			<div class="field">
				<div :id="`${uid}-related-collection`" class="type-label">{{ $t('related_collection') }}</div>
				<RelatedCollectionSelect
					v-model="relatedCollection"
					:disabled="isExisting"
					:aria-labelledby="`${uid}-related-collection`"
				/>
			</div>

			<VInput
				disabled
				:model-value="currentPrimaryKey"
				:aria-label="$t('field_in_collection', { field: $t('primary_key'), collection: $t('this_collection') })"
			/>

			<RelatedFieldSelect
				v-model="junctionFieldCurrent"
				:aria-label="$t('foreign_key_to', { collection: $t('this_collection') })"
				:collection="junctionCollection"
				:disabled="autoGenerateJunctionRelation || isExisting"
			/>

			<div class="spacer" />
			<div class="spacer" />

			<RelatedFieldSelect
				v-model="junctionFieldRelated"
				:aria-label="$t('foreign_key_to', { collection: $t('related_collection') })"
				:collection="junctionCollection"
				:disabled="autoGenerateJunctionRelation || isExisting"
			/>

			<VInput
				v-model="relatedPrimaryKey"
				:aria-label="$t('field_in_collection', { field: $t('primary_key'), collection: $t('related_collection') })"
				disabled
				:placeholder="$t('primary_key') + '...'"
			/>

			<div class="spacer" />

			<VCheckbox v-if="!isExisting" v-model="autoGenerateJunctionRelation" block :label="$t('auto_fill')" />

			<VIcon class="arrow" name="arrow_forward" />
			<VIcon class="arrow" name="arrow_back" />
		</div>

		<VDivider v-if="!isExisting" large :inline-title="false">{{ $t('corresponding_field') }}</VDivider>

		<div v-if="!isExisting" class="corresponding">
			<div class="field">
				<div class="type-label">{{ $t('create_field') }}</div>
				<VCheckbox v-model="hasCorresponding" block :label="correspondingLabel" />
			</div>
			<div class="field">
				<div :id="`${uid}-field-name`" class="type-label">{{ $t('field_name') }}</div>
				<VInput
					v-model="correspondingFieldKey"
					:disabled="hasCorresponding === false"
					:placeholder="$t('field_name') + '...'"
					db-safe
					:aria-labelledby="`${uid}-field-name`"
				/>
			</div>
			<VIcon name="arrow_forward" class="arrow" />
		</div>

		<div class="sort-field">
			<VDivider large :inline-title="false">{{ $t('sort_field') }}</VDivider>
			<RelatedFieldSelect
				v-model="sortField"
				:aria-label="$t('sort_field')"
				:collection="junctionCollection"
				:type-allow-list="['integer', 'bigInteger', 'float', 'decimal']"
				:disabled-fields="unsortableJunctionFields"
				:placeholder="$t('add_sort_field') + '...'"
				nullable
			/>
		</div>

		<div class="relational-triggers">
			<VDivider class="field full" large :inline-title="false">{{ $t('relational_triggers') }}</VDivider>

			<div class="field">
				<div :id="`${uid}-referential-action-field-label-o2m`" class="type-label">
					{{
						$t('referential_action_field_label_o2m', {
							collection: junctionCollection || '',
						})
					}}
				</div>
				<VSelect
					v-model="deselectAction"
					:placeholder="$t('choose_action') + '...'"
					:items="[
						{
							text: $t('referential_action_set_null', {
								collection: junctionCollection,
								field: junctionFieldCurrent,
							}),
							value: 'nullify',
						},
						{
							text: $t('referential_action_cascade', {
								collection: junctionCollection,
								field: junctionFieldCurrent,
							}),
							value: 'delete',
						},
					]"
					:aria-labelledby="`${uid}-referential-action-field-label-o2m`"
				/>
			</div>

			<div class="field">
				<div :id="`${uid}-referential-action-field-label-m2o`" class="type-label">
					{{
						$t('referential_action_field_label_m2o', {
							collection: collection || 'related',
						})
					}}
				</div>
				<VSelect
					v-model="onDeleteCurrent"
					:disabled="junctionCollection === collection"
					:placeholder="$t('choose_action') + '...'"
					:items="[
						{
							text: $t('referential_action_set_null', { field: junctionFieldCurrent }),
							value: 'SET NULL',
						},
						{
							text: $t('referential_action_set_default', { field: junctionFieldCurrent }),
							value: 'SET DEFAULT',
						},
						{
							text: $t('referential_action_cascade', {
								collection: junctionCollection,
								field: junctionFieldCurrent,
							}),
							value: 'CASCADE',
						},
						{
							text: $t('referential_action_no_action'),
							value: 'NO ACTION',
						},
					]"
					:aria-labelledby="`${uid}-referential-action-field-label-m2o`"
				/>
			</div>

			<div class="field">
				<div :id="`${uid}-referential-action-field-label-m2o-2`" class="type-label">
					{{
						$t('referential_action_field_label_m2o', {
							collection: relatedCollection || 'related',
						})
					}}
				</div>
				<VSelect
					v-model="onDeleteRelated"
					:disabled="junctionCollection === relatedCollection"
					:placeholder="$t('choose_action') + '...'"
					:items="[
						{
							text: $t('referential_action_set_null', { field: junctionFieldRelated }),
							value: 'SET NULL',
						},
						{
							text: $t('referential_action_set_default', { field: junctionFieldRelated }),
							value: 'SET DEFAULT',
						},
						{
							text: $t('referential_action_cascade', {
								collection: junctionCollection,
								field: junctionFieldRelated,
							}),
							value: 'CASCADE',
						},
						{
							text: $t('referential_action_no_action'),
							value: 'NO ACTION',
						},
					]"
					:aria-labelledby="`${uid}-referential-action-field-label-m2o-2`"
				/>
			</div>
		</div>

		<VNotice v-if="generationInfo.length > 0" class="generated-data" type="warning">
			<span>
				{{ $t('new_data_alert') }}

				<ul>
					<li v-for="(data, index) in generationInfo" :key="index">
						<span class="field-name">{{ data.name }}</span>
					</li>
				</ul>
			</span>
		</VNotice>
	</div>
</template>

<style lang="scss" scoped>
@use '@/styles/mixins';

.grid {
	--v-select-font-family: var(--theme--fonts--monospace--font-family);
	--v-input-font-family: var(--theme--fonts--monospace--font-family);

	position: relative;
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 0.6875rem 1.5625rem;

	.v-icon.arrow {
		--v-icon-color: var(--theme--primary);

		position: absolute;
		transform: translateX(-50%);
		pointer-events: none;

		html[dir='rtl'] & {
			transform: translateX(50%) scaleX(-1);
		}

		&:first-of-type {
			inset-block-start: 6.5625rem;
			inset-inline-start: 32.5%;
		}

		&:last-of-type {
			inset-block-start: 10.6875rem;
			inset-inline-start: 67.4%;
		}
	}
}

.v-input.matches {
	--v-input-color: var(--theme--primary);
}

.type-label {
	margin-block-end: 0.4375rem;
}

.v-divider {
	margin: 2.6875rem 0 1.375rem;
}

.v-list {
	--v-list-item-content-font-family: var(--theme--fonts--monospace--font-family);
}

.corresponding {
	position: relative;
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.6875rem 1.8125rem;

	.arrow {
		--v-icon-color: var(--theme--primary);

		position: absolute;
		inset-block-end: 0.9375rem;
		inset-inline-start: 50%;
		transform: translateX(-50%);

		html[dir='rtl'] & {
			transform: translateX(50%) scaleX(-1);
		}
	}
}

.v-notice {
	margin-block-end: 2rem;
}

.generated-data {
	margin-block-start: 2rem;

	ul {
		padding-block-start: 0.25rem;
		padding-inline-start: 1.375rem;
	}

	.field-name {
		font-family: var(--theme--fonts--monospace--font-family);
	}
}

.sort-field {
	--v-input-font-family: var(--theme--fonts--monospace--font-family);

	.v-divider {
		margin-block: 2.6875rem 1.375rem;
	}
}

.relational-triggers {
	--theme--form--column-gap: 0.6875rem;
	--theme--form--row-gap: 1.375rem;

	@include mixins.form-grid;

	.v-divider {
		margin-block: 2.6875rem 0;
	}
}
</style>
