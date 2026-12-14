import type { Filter, Query, Relation } from '@directus/types';
import type { Knex } from 'knex';

export type M2ONode = {
	type: 'm2o';
	name: string;
	children: ChildNode[];
	query: Query;
	fieldKey: string;
	relation: Relation;
	parentKey: string;
	relatedKey: string;

	/**
	 * Which permission cases have to be met on the current item for this field to return a value
	 */
	whenCase: number[];

	/**
	 * Permissions rules for the item access of the children of this item.
	 */
	cases: Filter[];

	/** See `AST['versioned']` */
	versioned: boolean;

	/** See `FieldNode['implicit']` */
	implicit?: boolean;
	defaultSort: false;
};

export type A2MNode = {
	type: 'a2o';
	names: string[];
	children: {
		[collection: string]: ChildNode[];
	};
	query: {
		[collection: string]: Query;
	};
	relatedKey: {
		[collection: string]: string;
	};

	fieldKey: string;
	relation: Relation;
	parentKey: string;

	/**
	 * Which permission cases have to be met on the current item for this field to return a value
	 */
	whenCase: number[];

	/**
	 * Permissions rules for the item access of the children of this item.
	 */
	cases: {
		[collection: string]: Filter[];
	};

	/** See `AST['versioned']` */
	versioned: boolean;

	/** See `FieldNode['implicit']` */
	implicit?: boolean;
	defaultSort: false;
};

export type O2MNode = {
	type: 'o2m';
	name: string;
	children: ChildNode[];
	query: Query;
	fieldKey: string;
	relation: Relation;
	parentKey: string;
	relatedKey: string;

	/**
	 * Which permission cases have to be met on the current item for this field to return a value
	 */
	whenCase: number[];

	/**
	 * Permissions rules for the item access of the children of this item.
	 */
	cases: Filter[];

	/** See `AST['versioned']` */
	versioned: boolean;

	/** See `FieldNode['implicit']` */
	implicit?: boolean;

	/** See `AST['defaultSort']` */
	defaultSort: boolean;
};

export type NestedCollectionNode = M2ONode | O2MNode | A2MNode;

export type FieldNode = {
	type: 'field';
	name: string;
	fieldKey: string;
	/** If the field was created through alias query parameters */
	alias: boolean;

	/**
	 * Added by expanding a wildcard rather than requested by name. `validateAst` drops implicit nodes of fields the
	 * user can't read instead of rejecting the request.
	 */
	implicit?: boolean;

	/**
	 * Which permission cases have to be met on the current item for this field to return a value
	 */
	whenCase: number[];
};

export type FunctionFieldNode = {
	type: 'functionField';
	name: string;
	fieldKey: string;
	query: Query;
	relatedCollection: string;

	/**
	 * Which permission cases have to be met on the current item for this field to return a value
	 */
	whenCase: number[];
	/**
	 * Permissions rules for the item access of the related collection of this item.
	 */
	cases: Filter[];

	/** See `FieldNode['implicit']` */
	implicit?: boolean;
};

/**
 * Requested version system field of a level of a versioned read, returned under `directus_version`
 */
export type VersionNode = {
	type: 'version';
	/** Requested path, e.g. `directus_version.type`. `directus_version` itself is requested as `directus_version.id`. */
	fieldKey: string;
};

export type ChildNode = NestedCollectionNode | FieldNode | FunctionFieldNode | VersionNode;

export type AST = {
	type: 'root';
	name: string;
	children: ChildNode[];
	query: Query;

	/**
	 * Permissions rules for the item access of the children of this item.
	 */
	cases: Filter[];

	/**
	 * Every level of the read includes versions of its items: live items, with the system fields of their published
	 * version, together with all other versions of the collection. The nodes describe the read of the live collections,
	 * which permissions are validated against. How a collection is read with its versions is in `schema.versioning`.
	 */
	versioned: boolean;

	/**
	 * `query.sort` is the default sort of the collection rather than requested. `validateAst` replaces it with a field
	 * the user can read.
	 */
	defaultSort: boolean;
};

/**
 * A collection read of `runAst`: the root, a nested m2o or o2m node, or one related collection of an a2o node
 */
export type ReadLevel = {
	collection: string;
	children: ChildNode[];
	query: Query;
	cases: Filter[];
	/** Subquery the rows are read from instead of the table of the collection */
	source?: Knex.QueryBuilder | undefined;
};
