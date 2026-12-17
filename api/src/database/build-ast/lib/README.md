# AST Building

## Naming

- **buildAST()** function that turns a user Query into a validated ASTNode
- **planRead()** turns a ASTNode into a ReadPlan
- **executePlan()** turns the ReadPlan into a KnexQuery and then executes it. Also processes the returned data

## Filter

### Filter levels

To make filters more user friendly, we allow certain "implicit" shortcuts that will be added
TBD: either before being passed into the buildAST or from turning a ASTNode into a ReadPlan

### Basic Schema
```
Articles (id, title, author, tags, publish_date, blocks)
Users (id, name)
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

Get all articles that dont have a title that is either "A" or "B"
```json
{
    "title": {
		"_nin": ["A", "B"]
	}
}
```

### Single Relational Read

Get all articles that have a author with the name "Tim"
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

The `_some` and `_none` filters are only ever allowed to be used after a Many Relation field like tags.

Get all articles that have a at least 1 tag that contains "release"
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
		},
	]
}
```

Get all articles that have a title that are equals "A" **or** "B"
```json
{
    "_or_": [
		{
			"title": {
				"_eq": "A"
			}
		},
		{
			"title": {
				"_eq": "B"
			}
		},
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

**Nice to add**
Get all items that have a title with more than 10 characters
```json
{
	"count(title)": {
		"_gte": 10
	}
}
```

**Invalid Filters**
After a function, no further field select can be made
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
				"_eq": 1990
			},
			{
				"_eq": 1991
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

Get all items that have been published 1 year in the past
```json
{
	"publish_date": {
		"_eq": "$NOW(-1 year)"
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
		"_and": [
			{"_starts_with": "A"},
			{"_ends_with": "B"}
		]
	}
}
```

#### Implicit Some

Get all articles that have a at least 1 tag that contains "release"
```json
{
    "author": {
		"tags": {
			"tag": {
				"_contains": "release"
			}
		}
	}
}
```

turns into

```json
{
    "author": {
		"tags": {
			"_some": {
				"tag": {
					"_contains": "release"
				}
			}
		}
	}
}
```

The reason is that on a to many relation (o2m) or (o2a) we default to **some**.
As (m2o) and (a2o) relations just reference a single item, **some** and **none** make no sense there

#### Logical operator movement

Logical operators get moved up so that the ReadPlan can properly store them (ResolvedFilter)

```json
{
	"year(publish_date)": {
		"_and": [
			{
				"_eq": 1990
			},
			{
				"_eq": 1991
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
				"_eq": 1990
			}
		},
		{
			"year(publish_date)": {
				"_eq": 1991
			}
		}
	]
}
```

Logical operator movement cannot cross many relations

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

The first one reads all items that have at least 1 tag that contains "Tic" and "Tac" and "Toe".
So for an item to return it must have the tag "Tic Tac Toe"

The second one reads all items that have (at least 1 tag that contains "Tic") and (at least 1 tag that contains "Tac") and (at least 1 tag that contains "Toe")
On the contrast, an item here gets returned as long as there are 3 items that each have "Tic", "Tac" and "Toe" in it's names

#### Logical operator simplifications

Two `_and` or `_or` operators can be merged into a single one like so:

```json
{
	"_and": [
		"_and": [
			{
				"title": {
					"_contains": "A"
				}
			}
		],
		"_and": [
			{
				"title": {
					"_contains": "B"
				}
			}
		],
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
		}
		{
			"title": {
				"_contains": "B"
			}
		}
	]
}
```

And `_and` or `_or` operators that don't add any information can be removed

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
			],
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
		}
	]
}
```

### ResolvedFilter simplifications

Instead of supporting "_eq" and "_neq" and so on as different operators, we introduce a "_not" operations that negates it's ResolvedFilter inside

Instead of supporting "_contains" and "_icontains" and so on, we add a flag to each conditional filter, that both sides should be made lower case for the comparison

We wont support a "_not" or "_case_insensitive" on the Query level though for now.
