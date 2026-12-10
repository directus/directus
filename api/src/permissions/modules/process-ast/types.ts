export type CollectionKey = string;
export type FieldKey = string;
export type QueryPath = string[];

export type FieldMapGroup = 'action' | 'read';

/** Which collections' permissions grant the fields of a requirement */
export type AccessRule = {
	/** Collections whose permissions may grant the fields, combined. Defaults to the collection of the path */
	grantedBy?: CollectionKey[];
	/** Skipped when there are no permissions for any of `grantedBy` */
	optional?: boolean;
};

/**
 * Fields the permissions of one of `grantedBy` have to grant, for the action of the request (`action`: selected fields
 * and fields of `aggregate`/`group`) or for reading (`read`: fields used in `filter`/`sort`).
 *
 * An empty set requires access to the collection without any of its fields, like relational counts or `$FOLLOW`
 * relations.
 */
export type AccessRequirement = Required<AccessRule> & {
	/** Query path that reads the fields, named in errors */
	path: string;
	/** Collection named in errors */
	collection: CollectionKey;
	group: FieldMapGroup;
	fields: Set<FieldKey>;
};
