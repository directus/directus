import type { Permission, PermissionsAction, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';

export interface Context {
	schema: SchemaOverview;
	knex: Knex;
}

export type CollectionKey = string;
export type FieldKey = string;

declare const resolved: unique symbol;

/** A permission with its fields as a set. Its filters may hold dynamic variables */
export type RawRule = Omit<Permission, 'fields'> & { fields: ReadonlySet<FieldKey> };

/** A rule with its dynamic variables resolved, required to apply its filters: unresolved, `_neq` matches every row */
export type Rule = RawRule & { readonly [resolved]: true };

export type RawActionRules = ReadonlyMap<CollectionKey, RawRule[]>;
export type ActionRules = ReadonlyMap<CollectionKey, Rule[]>;

/** Rules of `read` and `A`. `null` in its place means full access */
export type RawAccess<A extends PermissionsAction = 'read'> = { [K in A]: Record<'read' | K, RawActionRules> }[A];
export type Access<A extends PermissionsAction = 'read'> = { [K in A]: Record<'read' | K, ActionRules> }[A];
