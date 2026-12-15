import type { Accountability, Filter, PermissionsAction, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';

export interface Context {
	schema: SchemaOverview;
	knex: Knex;
	accountability?: Accountability;
}

export type CollectionKey = string;
export type FieldKey = string;

/** A permission rule: the filter of the rows it grants and the fields it grants on them, `*` for all */
export type Rule = { filter: Filter; fields: ReadonlySet<FieldKey> };

/** Rules of one action per collection, without the collections it has no rules for */
export type ActionRules = ReadonlyMap<CollectionKey, Rule[]>;

/**
 * Rules per action, see `fetchRules`. `read` is always present, other actions only when `fetchRules` was asked for
 * them. Where `null` is accepted instead, it stands for full access
 */
export type Access = { read: ActionRules } & Partial<Record<Exclude<PermissionsAction, 'read'>, ActionRules>>;
