#!/usr/bin/env node
/* eslint-disable no-console */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const USAGE = `Calculates the automated score of an accessibility audit from its axe results.

  node score.mjs <folder with axe-*.json files>

Name full-page scans axe-<state>.json and scans limited to an overlay axe-<state>.scoped.json.
Add .dark before .scoped or .json for scans in the dark theme: axe-<state>.dark.json, axe-<state>.dark.scoped.json.`;

// Audit weights of the accessibility category in Lighthouse 13.8.0 (core/config/default-config.js).
const WEIGHTS = {
	10: `aria-allowed-attr aria-hidden-body aria-required-attr aria-required-children aria-required-parent aria-roles
		aria-valid-attr-value aria-valid-attr button-name duplicate-id-aria image-alt input-button-name input-image-alt
		label meta-refresh meta-viewport select-name video-caption`,
	7: `accesskeys aria-command-name aria-conditional-attr aria-dialog-name aria-hidden-focus aria-input-field-name
		aria-meter-name aria-progressbar-name aria-prohibited-attr aria-text aria-toggle-field-name aria-tooltip-name
		aria-treeitem-name bypass color-contrast definition-list dlitem document-title frame-title html-has-lang
		html-lang-valid link-in-text-block link-name list listitem object-alt tabindex target-size td-headers-attr
		th-has-data-cells valid-lang`,
	3: 'form-field-multiple-labels heading-order html-xml-lang-mismatch landmark-one-main skip-link',
	1: 'aria-deprecated-role autocomplete-valid presentation-role-conflict svg-img-alt',
};

const weightOf = new Map(
	Object.entries(WEIGHTS).flatMap(([weight, rules]) => rules.split(/\s+/).map((rule) => [rule, Number(weight)])),
);

// The dev server injects the Vue DevTools button. Production builds do not ship it.
const isDevTools = (node) => /vue-devtools|panel-entry/.test(JSON.stringify(node.target));

function withoutDevTools(results) {
	return results
		.map(({ id, nodes }) => ({ id, nodes: nodes.filter((node) => !isDevTools(node)).length }))
		.filter(({ nodes }) => nodes > 0);
}

function score(passed, failed) {
	const applicable = [...new Set([...passed, ...failed])].filter((rule) => weightOf.has(rule));
	const sum = (rules) => rules.reduce((total, rule) => total + weightOf.get(rule), 0);
	const total = sum(applicable);
	const earned = sum(applicable.filter((rule) => !failed.has(rule)));
	return { score: total ? Math.round((100 * earned) / total) : null, earned, total };
}

function median(sorted) {
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const [folder] = process.argv.slice(2);

if (!folder || folder.startsWith('-')) {
	console.log(USAGE);
	process.exit(folder === '--help' ? 0 : 1);
}

const files = readdirSync(folder)
	.filter((name) => /^axe-.+\.json$/.test(name))
	.sort();

if (files.length === 0) {
	console.error(`No axe-*.json files in ${folder}`);
	process.exit(1);
}

const allPassed = new Set();
const allFailed = new Set();
const fullPageScores = [];
const themes = new Map();

function themeTotals(theme) {
	if (!themes.has(theme)) themes.set(theme, { passed: new Set(), failed: new Set() });
	return themes.get(theme);
}

const rows = files.map((name) => {
	const { violations, passes } = JSON.parse(readFileSync(join(folder, name), 'utf8'));
	const failures = withoutDevTools(violations);
	const failed = new Set(failures.map(({ id }) => id));
	const passed = new Set(withoutDevTools(passes).map(({ id }) => id));
	const scoped = name.endsWith('.scoped.json');
	const theme = /\.dark(?:\.scoped)?\.json$/.test(name) ? 'dark' : 'light';
	const result = score(passed, failed);
	const totals = themeTotals(theme);

	failed.forEach((rule) => (allFailed.add(rule), totals.failed.add(rule)));
	passed.forEach((rule) => (allPassed.add(rule), totals.passed.add(rule)));
	if (!scoped && result.score !== null) fullPageScores.push(result.score);

	return {
		state: name.replace(/^axe-|(?:\.dark)?(?:\.scoped)?\.json$/g, ''),
		theme,
		scope: scoped ? 'overlay' : 'page',
		score: result.score,
		rules: failures.length,
		nodes: failures.reduce((total, { nodes }) => total + nodes, 0),
	};
});

const total = score(allPassed, allFailed);
const weightedFailures = [...allFailed].filter((rule) => weightOf.has(rule)).sort();
fullPageScores.sort((a, b) => a - b);

console.table(rows);
console.log(`Score: ${total.score} (${total.earned} of ${total.total} weight points)`);
console.log(`Weighted rules that failed: ${weightedFailures.length} (${weightedFailures.join(', ')})`);

for (const [theme, { passed, failed }] of themes) {
	const result = score(passed, failed);
	const others = [...themes].filter(([name]) => name !== theme).flatMap(([, totals]) => [...totals.failed]);
	const only = [...failed].filter((rule) => !others.includes(rule)).sort();
	const onlyText = themes.size > 1 ? `; failed only in ${theme}: ${only.join(', ') || 'none'}` : '';
	console.log(`Theme ${theme}: score ${result.score} (${result.earned} of ${result.total})${onlyText}`);
}

if (!themes.has('dark')) console.warn('No dark theme scans (axe-*.dark.json).');

if (fullPageScores.length > 0) {
	const range = `${fullPageScores[0]} to ${fullPageScores.at(-1)}`;
	console.log(`Full-page states: ${fullPageScores.length}, range ${range}, median ${median(fullPageScores)}`);
}
