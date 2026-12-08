import type { MappedFieldNames } from './functions.js';
import type { FieldOutputMap } from './output.js';
import type { ItemType, RelationalFields } from './schema.js';
import type {
	IfNever,
	IsDateTime,
	IsNullable,
	IsNumber,
	IsString,
	MaskedField,
	Merge,
	ReadField,
	UnpackList,
} from './utils.js';

/**
 * Filters
 */
export type QueryFilter<Schema, Item> = WrapLogicalFilters<NestedQueryFilter<Schema, Item>>;

/**
 * Query filters without logical filters
 */
export type NestedQueryFilter<Schema, Item> =
	UnpackList<Item> extends infer FlatItem
		? Partial<
				Merge<
					{
						[Field in keyof FlatItem]?: NestedRelationalFilter<Schema, FlatItem, Field>;
					},
					MappedFieldNames<Schema, Item> extends infer Funcs
						? {
								[Func in keyof Funcs]?: Funcs[Func] extends infer Field
									? Field extends keyof FlatItem
										? NestedRelationalFilter<Schema, FlatItem, Field>
										: never
									: never;
							}
						: never
				>
			>
		: never;

/**
 * Allow for relational filters
 */
export type NestedRelationalFilter<Schema, Item, Field extends keyof Item> =
	| (Field extends RelationalFields<Schema, Item>
			? WrapRelationalFilters<NestedQueryFilter<Schema, Extract<Item[Field], ItemType<Schema>>>>
			: never)
	| (Item[Field] extends MaskedField<any> ? MaskedFilterOperators : FilterOperators<ReadField<Item[Field]>>);

/**
 * All regular filter operators
 *
 * TODO would love to filter this based on field type but thats not accurate enough in the schema atm
 */
export type FilterOperators<
	FieldType,
	Type = Exclude<FieldType, null>,
	T = FieldType extends keyof FieldOutputMap ? FieldOutputMap[FieldType] : FieldType,
> = MapFilterOperators<{
	_eq: T;
	_neq: T;
	_gt: IsDateTime<Type, string, IsNumber<T, number, never>>;
	_gte: IsDateTime<Type, string, IsNumber<T, number, never>>;
	_lt: IsDateTime<Type, string, IsNumber<T, number, never>>;
	_lte: IsDateTime<Type, string, IsNumber<T, number, never>>;
	_in: T[];
	_nin: T[];
	_between: IsDateTime<Type, [T, T], IsNumber<T, [T, T], never>>;
	_nbetween: IsDateTime<Type, [T, T], IsNumber<T, [T, T], never>>;
	_contains: IsDateTime<Type, never, IsString<T, string, never>>;
	_ncontains: IsDateTime<Type, never, IsString<T, string, never>>;
	_icontains: IsDateTime<Type, never, IsString<T, string, never>>;
	_nicontains: IsDateTime<Type, never, IsString<T, string, never>>;
	_ieq: IsDateTime<Type, never, IsString<T, string, never>>;
	_nieq: IsDateTime<Type, never, IsString<T, string, never>>;
	_starts_with: IsDateTime<Type, never, IsString<T, string, never>>;
	_istarts_with: IsDateTime<Type, never, IsString<T, string, never>>;
	_nstarts_with: IsDateTime<Type, never, IsString<T, string, never>>;
	_nistarts_with: IsDateTime<Type, never, IsString<T, string, never>>;
	_ends_with: IsDateTime<Type, never, IsString<T, string, never>>;
	_iends_with: IsDateTime<Type, never, IsString<T, string, never>>;
	_nends_with: IsDateTime<Type, never, IsString<T, string, never>>;
	_niends_with: IsDateTime<Type, never, IsString<T, string, never>>;
	_empty: boolean;
	_nempty: boolean;
	_nnull: IsNullable<FieldType, boolean, never>;
	_null: IsNullable<FieldType, boolean, never>;
	_json: Record<string, FilterOperators<string | number | boolean | null>>;
	_intersects: T;
	_nintersects: T;
	_intersects_bbox: T;
	_nintersects_bbox: T;
	// regex is not available over the API https://directus.com/docs/guides/connect/filter-rules#available-operators
	// _regex: IsDateTime<Type, never, IsString<T, string, never>>;
}>;

/**
 * The only operators the API accepts on every masked field
 */
type MaskedFilterOperators = { _null?: boolean; _nnull?: boolean };

// filter not applicable filters based on "never" types
type MapFilterOperators<Filters extends object> = {
	[Key in keyof Filters as IfNever<Filters[Key], never, Key>]?: Filters[Key];
};

/**
 * Relational filter operators
 */
export type RelationalFilterOperators = '_some' | '_none';

export type WrapRelationalFilters<Filters> =
	| {
			[Operator in RelationalFilterOperators]?: Filters;
	  }
	| Filters;

/**
 * Logical filter operations
 */
export type LogicalFilterOperators = '_or' | '_and';

export type WrapLogicalFilters<Filters extends object> =
	| {
			[Operator in LogicalFilterOperators]?: WrapLogicalFilters<Filters>[];
	  }
	| Filters;
