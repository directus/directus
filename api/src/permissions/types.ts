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

/**
 * Rules of a collection per action. `read` is always present, empty without read access; other actions are left out
 * without access or when `fetchAccess` wasn't asked for them
 */
export type CollectionRules = { read: Rule[] } & Partial<Record<Exclude<PermissionsAction, 'read'>, Rule[]>>;

/** Rules per collection, see `fetchAccess`. Where `null` is accepted instead, it stands for full access */
export type Access = ReadonlyMap<CollectionKey, CollectionRules>;
