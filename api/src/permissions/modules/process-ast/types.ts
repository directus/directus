export type CollectionKey = string;
export type FieldKey = string;
export type QueryPath = string[];

/**
 * Which permissions a requirement is checked against: those of the request's own action (`action`, f.e. `update` for
 * an update) or the `read` ones. Equal for read requests.
 */
export type PermissionAction = 'action' | 'read';

/** Which collections' permissions grant the fields of a requirement */
export type AccessRule = {
	/**
	 * Collections whose permissions grant the fields. Their permissions are combined, so a field granted by any of them
	 * counts, f.e. `[articles, articles_versions]` for fields selected on a versioned level. Defaults to `[collection]`.
	 */
	grantedBy?: CollectionKey[];
	/**
	 * Skips the requirement when there are no permissions at all for any of `grantedBy`, instead of throwing. For
	 * requirements that only matter when the user can access those collections, f.e. the live side of a versioned level's
	 * `filter`, whose live rows are excluded by the cases without access.
	 */
	optional?: boolean;
};

/**
 * Fields the combined permissions of `grantedBy` have to grant at a query path.
 *
 * An empty set requires access to the collection without any of its fields, like relational counts or `$FOLLOW`
 * relations.
 */
export type AccessRequirement = Required<AccessRule> & {
	/** Dot-notation query path the fields are read at, f.e. `author.avatar`, named in errors */
	path: string;
	/** Collection the fields belong to, named in errors. May be a shadow table */
	collection: CollectionKey;
	/**
	 * `action` for selected fields and fields of `aggregate`/`group`, which are returned by the request; `read` for
	 * fields only used to find the items, in `filter`/`sort`, and for shadow tables
	 */
	checkedAs: PermissionAction;
	/** Fields of `collection`; version system fields `directus_version(.<key>)` only require access to the collection */
	fields: Set<FieldKey>;
};
