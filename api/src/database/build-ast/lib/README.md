# AST Building

## Filter

### Filter levels

To make filters more user friendly, we allow certain "implicit" shortcuts. TBD: whether they are expanded before the
query is passed into buildAst, or while turning an ASTNode into a ReadPlan

### Basic Schema

```
Articles (id, title, author, tags, publish_date, blocks)
Users (id, name, articles)
Tags (id, tag)
ArticlesBlocks (id, article_id, collection, item)
TextBlock (id, text)
NumberBlock (id, number)
```

### Simple Read

Get all articles that have a title that equals "Hello World"

```json
{
	"title": {
		"_eq": "Hello World"
	}
}
```

Get all articles that don't have a title that is either "A" or "B"

```json
{
	"title": {
		"_nin": ["A", "B"]
	}
}
```

### Single Relational Read

Get all articles that have an author with the name "Tim"

```json
{
	"author": {
		"name": {
			"_eq": "Tim"
		}
	}
}
```

### Many Relational Read

The `_some` and `_none` filters can only be used directly after a Many Relation field (o2m or o2a) like tags.

Get all articles that have at least 1 tag that contains "release"

```json
{
	"tags": {
		"_some": {
			"tag": {
				"_contains": "release"
			}
		}
	}
}
```

Get all articles that have no tag that equals "dev"

```json
{
	"tags": {
		"_none": {
			"tag": {
				"_eq": "dev"
			}
		}
	}
}
```

The Many Relation field can be on any level, also after an m2o or a2o field or inside another `_some` or `_none`.

Get all articles whose author has at least 1 article with a title that contains "release"

```json
{
	"author": {
		"articles": {
			"_some": {
				"title": {
					"_contains": "release"
				}
			}
		}
	}
}
```

Get all users that have at least 1 article without the tag "dev"

```json
{
	"articles": {
		"_some": {
			"tags": {
				"_none": {
					"tag": {
						"_eq": "dev"
					}
				}
			}
		}
	}
}
```

An a2o field can point to items of several collections, so it always needs a collection scope (`<field>:<collection>`)
when used in a filter. The scope decides which collection the rest of the path is read from.

Get all articles that have at least 1 text block that contains "release"

```json
{
	"blocks": {
		"_some": {
			"item:TextBlock": {
				"text": {
					"_contains": "release"
				}
			}
		}
	}
}
```

Blocks whose `item` points to a different collection, like a NumberBlock, don't match.

A relation can also be followed from the other side when it has no Many Relation field, using
`$FOLLOW(<collection>, <field>)`. It works like an o2m field: `<collection>` is the related collection and `<field>` its
m2o field that points back.

Get all users that have at least 1 article with a title that contains "release", without using `Users.articles`

```json
{
	"$FOLLOW(Articles, author)": {
		"_some": {
			"title": {
				"_contains": "release"
			}
		}
	}
}
```

When `<field>` is an a2o field, it works like an o2a field: `$FOLLOW(ArticlesBlocks, item)` from TextBlock reads the
blocks that point to that text block. The field that holds the collection is taken from the relation, so blocks that
point to a NumberBlock with the same id don't match.

When an m2o or a2o field on the way is empty, the item counts as having no related items: `_some` doesn't match and
`_none` does. So an article without an author is returned by `{ "author": { "articles": { "_none": {...} } } }`. This
keeps `_none` the exact opposite of `_some`.

### Logical Operator

Get all articles that have a title that starts with "Hello" **and** ends with "World"

```json
{
	"_and": [
		{
			"title": {
				"_starts_with": "Hello"
			}
		},
		{
			"title": {
				"_ends_with": "World"
			}
		}
	]
}
```

Get all articles that have a title that equals "A" **or** "B"

```json
{
	"_or": [
		{
			"title": {
				"_eq": "A"
			}
		},
		{
			"title": {
				"_eq": "B"
			}
		}
	]
}
```

### Function Parameters

Get all items that have been published in the year 1990

```json
{
	"year(publish_date)": {
		"_eq": 1990
	}
}
```

**Nice to add** Get all items that have a title with more than 10 characters

```json
{
	"count(title)": {
		"_gt": 10
	}
}
```

**Invalid Filters** After a function, no further field select can be made

```json
{
	"count(tags)": {
		"tag": {
			"_contains": "A"
		}
	}
}
```

### Function x Logical Operators

```json
{
	"year(publish_date)": {
		"_and": [
			{
				"_gte": 1990
			},
			{
				"_lte": 1995
			}
		]
	}
}
```

### Dynamic Variables

Get all items that will be published in the future

```json
{
	"publish_date": {
		"_gt": "$NOW"
	}
}
```

Get all items that have been published since 1 year in the past

```json
{
	"publish_date": {
		"_gte": "$NOW(-1 year)"
	}
}
```

Get all items that have an author name that matches your name

```json
{
	"author": {
		"name": {
			"_eq": "$CURRENT_USER.first_name"
		}
	}
}
```

### Implicit Operators

#### Implicit Eq

A plain value instead of an operator object means `_eq`

```json
{
	"title": "Hello World"
}
```

turns into

```json
{
	"title": {
		"_eq": "Hello World"
	}
}
```

When the path ends on a relational field, the related item's primary key is compared. On an m2o field that is the stored
key, so `{ "author": 1 }` returns all articles of the user with the id 1. On a Many Relation field, Implicit Some
applies as well, so `{ "tags": 3 }` turns into `{ "tags": { "_some": { "id": { "_eq": 3 } } } }`. Any other operator
written directly on a Many Relation field compares the related primary key the same way, except `_null` and `_empty`,
which ask whether there are related items: `{ "tags": { "_null": true } }` turns into `{ "tags": { "_none": {} } }` and
`{ "tags": { "_nnull": true } }` into `{ "tags": { "_some": {} } }`.

#### Implicit And

Get all items that have a title that starts with "A" **and** ends with "B"

```json
{
	"title": {
		"_starts_with": "A",
		"_ends_with": "B"
	}
}
```

turns into

```json
{
	"title": {
		"_and": [{ "_starts_with": "A" }, { "_ends_with": "B" }]
	}
}
```

#### Implicit And inside an `_or`

Multiple keys in one object always mean **and**, also when the object is a branch of an `_or`

```json
{
	"_or": [
		{
			"title": {
				"_eq": "A"
			},
			"author": {
				"name": {
					"_eq": "Tim"
				}
			}
		}
	]
}
```

turns into

```json
{
	"_or": [
		{
			"_and": [
				{
					"title": {
						"_eq": "A"
					}
				},
				{
					"author": {
						"name": {
							"_eq": "Tim"
						}
					}
				}
			]
		}
	]
}
```

so it reads as "title is A **and** the author is Tim". This expansion is done by `parseFilter` before the filter reaches
buildAst, so every object in a query filter or permission rule has a single key by then.

#### Implicit Some

Get all articles that have at least 1 tag that contains "release"

```json
{
	"tags": {
		"tag": {
			"_contains": "release"
		}
	}
}
```

turns into

```json
{
	"tags": {
		"_some": {
			"tag": {
				"_contains": "release"
			}
		}
	}
}
```

The reason is that on a to many relation (o2m) or (o2a) we default to **some**. As (m2o) and (a2o) relations just
reference a single item, **some** and **none** make no sense there

Implicit Some is applied before Implicit And and Logical operator movement, at the Many Relation field. So all
conditions written in one object below that field end up in a single `_some`

```json
{
	"tags": {
		"tag": {
			"_starts_with": "A",
			"_ends_with": "B"
		}
	}
}
```

turns into

```json
{
	"tags": {
		"_some": {
			"tag": {
				"_and": [{ "_starts_with": "A" }, { "_ends_with": "B" }]
			}
		}
	}
}
```

and not into an `_and` of two separate `_some`. The reason is performance: a single `_some` is a single subquery, which
reads the related table and evaluates its permissions only once (see Relational operator merging). As a result, a tag
has to match both conditions. Conditions in separate branches, like
`{ "_and": [{ "tags": {...} }, { "tags": {...} }] }`, still become separate `_some` and can be matched by different
tags.

#### Logical operator movement

Logical operators get moved up so that the ReadPlan can properly store them (ResolvedFilter)

```json
{
	"year(publish_date)": {
		"_and": [
			{
				"_gte": 1990
			},
			{
				"_lte": 1995
			}
		]
	}
}
```

turns into

```json
{
	"_and": [
		{
			"year(publish_date)": {
				"_gte": 1990
			}
		},
		{
			"year(publish_date)": {
				"_lte": 1995
			}
		}
	]
}
```

Logical operator movement cannot always cross many relations: an `_and` cannot be moved out of a `_some`, and an `_or`
cannot be moved out of a `_none`

```json
{
	"tags": {
		"_some": {
			"_and": [
				{
					"tag": {
						"_contains": "Tic"
					}
				},
				{
					"tag": {
						"_contains": "Tac"
					}
				},
				{
					"tag": {
						"_contains": "Toe"
					}
				}
			]
		}
	}
}
```

cannot turn into

```json
{
	"_and": [
		{
			"tags": {
				"_some": {
					"tag": {
						"_contains": "Tic"
					}
				}
			}
		},
		{
			"tags": {
				"_some": {
					"tag": {
						"_contains": "Tac"
					}
				}
			}
		},
		{
			"tags": {
				"_some": {
					"tag": {
						"_contains": "Toe"
					}
				}
			}
		}
	]
}
```

as they mean different things.

The first one reads all items that have at least 1 tag that contains "Tic" and "Tac" and "Toe". So for an item to be
returned, it must have a single tag that contains all three, like "Tic Tac Toe"

The second one reads all items that have (at least 1 tag that contains "Tic") and (at least 1 tag that contains "Tac")
and (at least 1 tag that contains "Toe"). In contrast, an item here gets returned as long as each of "Tic", "Tac" and
"Toe" appears in one of its tags, even if they are in different tags

#### Logical operator simplifications

Two `_and` or `_or` operators can be merged into a single one like so:

```json
{
	"_and": [
		{
			"_and": [
				{
					"title": {
						"_contains": "A"
					}
				}
			]
		},
		{
			"_and": [
				{
					"title": {
						"_contains": "B"
					}
				}
			]
		}
	]
}
```

turns into

```json
{
	"_and": [
		{
			"title": {
				"_contains": "A"
			}
		},
		{
			"title": {
				"_contains": "B"
			}
		}
	]
}
```

An `_and` or `_or` with a single branch is removed and replaced by that branch

```json
{
	"_or": [
		{
			"title": {
				"_contains": "A"
			}
		}
	]
}
```

turns into

```json
{
	"title": {
		"_contains": "A"
	}
}
```

Only operators of the same kind merge: an `_and` inside an `_and`, or an `_or` inside an `_or`. A mixed nesting keeps
its structure, as merging would change the meaning

```json
{
	"_and": [
		{
			"title": {
				"_contains": "A"
			}
		},
		{
			"_or": [
				{
					"title": {
						"_contains": "B"
					}
				},
				{
					"title": {
						"_contains": "C"
					}
				}
			]
		}
	]
}
```

stays as it is, since it reads "A **and** (B **or** C)", not "A **and** B **and** C".

Duplicate branches of an `_and` or `_or` are removed, as `A and A` is the same as `A` (and `A or A` is the same as `A`)

```json
{
	"_or": [
		{
			"title": {
				"_contains": "A"
			}
		},
		{
			"title": {
				"_contains": "A"
			}
		}
	]
}
```

turns into

```json
{
	"_or": [
		{
			"title": {
				"_contains": "A"
			}
		}
	]
}
```

The `_or` that is left has a single branch, so the rule for removing an `_and` or `_or` with a single branch applies
next, leaving just `{ "title": { "_contains": "A" } }`.

This mostly happens when the filters of several permission rules are combined, as different policies often share the
same rule.

#### Relational operator merging

Multiple `_some` on the same path inside an `_or` can be merged into a single `_some` holding an `_or`. The whole path
up to the `_some` has to match, not just the last field: `author.articles._some` and `articles._some` don't merge, as
they read the articles of different items.

```json
{
	"_or": [
		{
			"tags": {
				"_some": {
					"tag": {
						"_eq": "A"
					}
				}
			}
		},
		{
			"tags": {
				"_some": {
					"tag": {
						"_eq": "B"
					}
				}
			}
		}
	]
}
```

turns into

```json
{
	"tags": {
		"_some": {
			"_or": [
				{
					"tag": {
						"_eq": "A"
					}
				},
				{
					"tag": {
						"_eq": "B"
					}
				}
			]
		}
	}
}
```

as "some tag is A **or** some tag is B" is the same as "some tag is A **or** B".

In the same way, multiple `_none` on the same path inside an `_and` can be merged into a single `_none` holding an `_or`

```json
{
	"_and": [
		{
			"tags": {
				"_none": {
					"tag": {
						"_eq": "A"
					}
				}
			}
		},
		{
			"tags": {
				"_none": {
					"tag": {
						"_eq": "B"
					}
				}
			}
		}
	]
}
```

turns into

```json
{
	"tags": {
		"_none": {
			"_or": [
				{
					"tag": {
						"_eq": "A"
					}
				},
				{
					"tag": {
						"_eq": "B"
					}
				}
			]
		}
	}
}
```

as "no tag is A **and** no tag is B" is the same as "no tag is A **or** B".

Both forms return the same rows, but the merged one is cheaper. Each `_some` or `_none` becomes its own subquery, which
also applies the related collection's permissions. Merging them reads the related table and evaluates its permissions
only once, and gives the database a single `IN` / `NOT IN` instead of several ones combined by `OR` / `AND`, which
databases optimize poorly.

For the same reason, logical operators are never moved out of a `_some` or `_none`, even where that would be valid: its
sub-filter can hold an `_and` or `_or` itself, so the merged form is the one that is kept.

The other combinations can't be merged, as they mean different things (see Logical operator movement): `_some` inside an
`_and` and `_none` inside an `_or`.

#### Empty filters

In user filters, empty arrays and empty objects are invalid and should error while parsing/validating the filter,
instead of being silently treated as "no condition".

```json
{ "_and": [] }
{ "_or": [{}] }
{ "title": {} }
{ "tags": { "_some": {} } }
```

Permission filters are the exception: there `{}` is a rule that gives full access, so it is allowed and cleaned up
instead:

- An `_or` holding `{}` matches every row, so the whole `_or` is replaced by `{}`
- A `{}` inside an `_and` adds no condition, so it is removed
- This repeats upwards, and if the whole filter ends up as `{}`, no condition is added at all

```json
{
	"_and": [
		{
			"_or": [
				{},
				{
					"status": {
						"_eq": "published"
					}
				}
			]
		},
		{
			"title": {
				"_contains": "A"
			}
		}
	]
}
```

turns into `{ "_and": [{}, { "title": { "_contains": "A" } }] }`, then into
`{ "_and": [{ "title": { "_contains": "A" } }] }` and finally into `{ "title": { "_contains": "A" } }`.

### ResolvedFilter simplifications

Instead of supporting "\_eq" and "\_neq" and so on as different operators, we introduce a "\_not" operation that negates
its ResolvedFilter inside

Instead of supporting "\_contains" and "\_icontains" and so on, we add a flag to each conditional filter, that both
sides should be made lower case for the comparison

We won't support a "\_not" or "\_case_insensitive" on the Query level though for now.

#### Operators in the plan

With `_not` and the case insensitive flag, the plan only needs these operators for conditions on a field. Every Query
field operator maps onto one of them:

| Plan operator      | Value                  | Case insensitive | Query operators it replaces                                               |
| ------------------ | ---------------------- | ---------------- | ------------------------------------------------------------------------- |
| `_eq`              | single value, not null | yes              | `_eq`, `_neq`, `_ieq`, `_nieq`                                            |
| `_lt`              | single value           | no               | `_lt`                                                                     |
| `_lte`             | single value           | no               | `_lte`                                                                    |
| `_gt`              | single value           | no               | `_gt`                                                                     |
| `_gte`             | single value           | no               | `_gte`                                                                    |
| `_in`              | list of values         | no               | `_in`, `_nin`                                                             |
| `_between`         | `[from, to]`           | no               | `_between`, `_nbetween`                                                   |
| `_null`            | none                   | no               | `_null`, `_nnull`, `_eq: null`, `_neq: null`, `_ieq: null`, `_nieq: null` |
| `_empty`           | none                   | no               | `_empty`, `_nempty`                                                       |
| `_contains`        | single value           | yes              | `_contains`, `_ncontains`, `_icontains`, `_nicontains`                    |
| `_starts_with`     | single value           | yes              | `_starts_with`, `_nstarts_with`, `_istarts_with`, `_nistarts_with`        |
| `_ends_with`       | single value           | yes              | `_ends_with`, `_nends_with`, `_iends_with`, `_niends_with`                |
| `_intersects`      | geometry               | no               | `_intersects`, `_nintersects`                                             |
| `_intersects_bbox` | geometry               | no               | `_intersects_bbox`, `_nintersects_bbox`                                   |

Mapping rules:

- An `n` operator (`_neq`, `_nin`, `_ncontains`, ...) becomes the plain operator wrapped in `_not`
- An `i` operator (`_ieq`, `_icontains`, ...) becomes the plain operator with the case insensitive flag
- `_null`, `_nnull`, `_empty` and `_nempty` take a boolean in the Query; `false` flips them, so `_null: false` becomes
  `_not(_null)` and `_nempty: false` becomes `_empty`
- A `null` value on `_eq` or `_ieq` becomes `_null`, and on `_neq` or `_nieq` it becomes `_not(_null)`, as `= NULL`
  never matches in SQL

Relational checks aren't conditions on a field, as they hold a sub-filter instead of a value and become a subquery. For
them the plan only needs `_some`: `_none` becomes `_not(_some)`, which also gives the empty m2o behavior from Many
Relational Read.

`_gte` and `_gt` are kept as their own operators, as `_not(_lt)` and `_not(_lte)` would also match rows where the field
is `NULL` (see below).

`_not` returns every row that its filter doesn't return, including rows where the field is `NULL`. So
`{ "title": { "_neq": "A" } }` also returns articles without a title, and `{ "title": { "_nin": ["A", "B"] } }` returns
articles without a title as well. The same rule makes `_none` (`_not(_some)`) return articles without an author.

In SQL, a comparison with `NULL` is neither true nor false, so a plain `NOT (title = 'A')` would skip those rows. `_not`
has to treat them as not matching its filter, for example by rendering `NOT (title = 'A') OR title IS NULL`. `_null` and
`_empty` are always true or false, so they don't need this: `_not(_null)` stays `title IS NOT NULL`.

Not part of the plan operators:

- `_json` filters on a value inside a JSON field. It becomes a path into the JSON field, like a function, and the
  operators inside it are mapped as above
- `_regex` and `_submitted` only exist for validation and are never used for reading
