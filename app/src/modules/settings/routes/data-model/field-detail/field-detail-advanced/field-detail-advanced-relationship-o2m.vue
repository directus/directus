<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { computed, useId } from 'vue';
import RelatedCollectionSelect from '../shared/related-collection-select.vue';
import RelatedFieldSelect from '../shared/related-field-select.vue';
import { syncFieldDetailStoreProperty, useFieldDetailStore } from '../store';
import VDivider from '@/components/v-divider.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VInput from '@/components/v-input.vue';
import VNotice from '@/components/v-notice.vue';
import VSelect from '@/components/v-select/v-select.vue';
import { useFieldsStore } from '@/stores/fields';
import { useRelationsStore } from '@/stores/relations';

const fieldDetailStore = useFieldDetailStore();
const relationsStore = useRelationsStore();
const fieldsStore = useFieldsStore();

const relatedCollection = syncFieldDetailStoreProperty('relations.o2m.collection');
const relatedField = syncFieldDetailStoreProperty('relations.o2m.field');
const sortField = syncFieldDetailStoreProperty('relations.o2m.meta.sort_field');
const onDelete = syncFieldDetailStoreProperty('relations.o2m.schema.on_delete');
const onDeselect = syncFieldDetailStoreProperty('relations.o2m.meta.one_deselect_action');

const { collection, editing, generationInfo } = storeToRefs(fieldDetailStore);

const isExisting = computed(() => editing.value !== '+');
const currentPrimaryKey = computed(() => fieldsStore.getPrimaryKeyFieldForCollection(collection.value!)?.field);

const unsortableJunctionFields = computed(() => {
	const fields = [];

	if (relatedCollection.value) {
		const relations = relationsStore.getRelationsForCollection(relatedCollection.value);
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
				v-model="relatedField"
				:aria-label="$t('field_in_collection', { field: $t('foreign_key'), collection: $t('related_collection') })"
				:collection="relatedCollection"
			/>

			<VIcon class="arrow" name="arrow_forward" />
		</div>

		<div class="sort-field">
			<VDivider large :inline-title="false">{{ $t('sort_field') }}</VDivider>

			<RelatedFieldSelect
				v-model="sortField"
				:aria-label="$t('sort_field')"
				:collection="relatedCollection"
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
							collection: relatedCollection || 'related',
						})
					}}
				</div>
				<VSelect
					v-model="onDeselect"
					:placeholder="$t('choose_action') + '...'"
					:items="[
						{
							text: $t('referential_action_set_null', { field: relatedField }),
							value: 'nullify',
						},
						{
							text: $t('referential_action_cascade', {
								collection: relatedCollection,
								field: relatedField,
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
					v-model="onDelete"
					:disabled="collection === relatedCollection"
					:placeholder="$t('choose_action') + '...'"
					:items="[
						{
							text: $t('referential_action_set_null', { field: relatedField }),
							value: 'SET NULL',
						},
						{
							text: $t('referential_action_set_default', { field: relatedField }),
							value: 'SET DEFAULT',
						},
						{
							text: $t('referential_action_cascade', {
								collection: relatedCollection,
								field: relatedField,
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
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.6875rem 1.8125rem;

	.v-icon.arrow {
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

.v-input.matches {
	--v-input-color: var(--theme--primary);
}

.v-list {
	--v-list-item-content-font-family: var(--theme--fonts--monospace--font-family);
}

.type-label {
	margin-block-end: 0.4375rem;
}

.v-divider {
	margin: 2.6875rem 0;
}

.corresponding {
	position: relative;
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 0.6875rem 1.8125rem;
	margin-block-start: 2.6875rem;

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
